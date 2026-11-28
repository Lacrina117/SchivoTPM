import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Html5Qrcode } from 'html5-qrcode';
import {
  AlertCircle,
  ArrowRight,
  Camera,
  CameraOff,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Cpu,
  MapPin,
  Play,
  QrCode,
  Search,
  Sparkles,
} from 'lucide-react';
import { useGemba } from '../context/GembaContext';
import { useAuth } from '../context/AuthContext';
import { offlineDb } from '../lib/offlineDb';
import { StationQuickGrid } from '../components/StationQuickGrid';
import type { Asset, PlantArea } from '../types';

const AREAS: ('Todas' | PlantArea)[] = [
  'Todas',
  'Tornos CNC',
  'Centros de Maquinado',
  'Ensamble',
];

const READER_ELEMENT_ID = 'gembaflow-qr-reader';

function normalizeScannedCode(rawText: string): string {
  const cleaned = rawText.trim().replace(/^gf:\/\//i, '');
  const parts = cleaned.split('/').filter(Boolean);
  const candidate = parts.length > 0 ? parts[parts.length - 1] : cleaned;
  return candidate.trim().toUpperCase();
}

export const Scan: React.FC = () => {
  const navigate = useNavigate();
  const { user, isSupervisor } = useAuth();
  const { assets, templates } = useGemba();

  const [selectedArea, setSelectedArea] = useState<'Todas' | PlantArea>('Todas');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedAsset, setSelectedAsset] = useState<Asset | null>(assets[0] ?? null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [scanBanner, setScanBanner] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const lastDecodedRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const isMountedRef = useRef(true);
  const assetsRef = useRef(assets);
  const templatesRef = useRef(templates);
  const isSupervisorRef = useRef(isSupervisor);

  useEffect(() => {
    assetsRef.current = assets;
  }, [assets]);

  useEffect(() => {
    templatesRef.current = templates;
  }, [templates]);

  useEffect(() => {
    isSupervisorRef.current = isSupervisor;
  }, [isSupervisor]);

  useEffect(() => {
    if (!selectedAsset && assets.length > 0) {
      setSelectedAsset(assets[0]);
    } else if (selectedAsset) {
      const fresh = assets.find((a) => a.id === selectedAsset.id);
      if (!fresh) {
        setSelectedAsset(assets[0] ?? null);
      } else if (fresh !== selectedAsset) {
        setSelectedAsset(fresh);
      }
    }
  }, [assets, selectedAsset]);

  const stopCamera = useCallback(async () => {
    const instance = scannerRef.current;
    if (!instance) {
      if (isMountedRef.current) setCameraActive(false);
      return;
    }
    try {
      if (instance.isScanning) {
        await instance.stop();
      }
      instance.clear();
    } catch {
      // Ignore cleanup errors
    } finally {
      scannerRef.current = null;
      if (isMountedRef.current) {
        setCameraActive(false);
      }
    }
  }, []);

  const lookupAssetByCode = useCallback(
    async (rawQrText: string) => {
      const code = normalizeScannedCode(rawQrText);
      const now = Date.now();
      if (lastDecodedRef.current.code === code && now - lastDecodedRef.current.at < 2000) {
        return;
      }
      lastDecodedRef.current = { code, at: now };

      const dbAssets = await offlineDb.assets.toArray();
      const sourceList = dbAssets.length > 0 ? dbAssets : assetsRef.current;

      // Exact match first so e.g. GROB-10 never accidentally matches GROB-1
      const exactMatch = sourceList.find(
        (a) => a.code.toUpperCase() === code || a.id.toUpperCase() === code
      );
      const partialMatch = exactMatch
        ? undefined
        : [...sourceList]
            .sort((a, b) => b.code.length - a.code.length)
            .find((a) => code.includes(a.code.toUpperCase()));
      const matched = exactMatch ?? partialMatch;

      if (matched) {
        setSelectedAsset(matched);
        await stopCamera();

        // For Machinist: scanning the machine QR opens its configured TPM steps immediately!
        if (!isSupervisorRef.current) {
          const allTpls = templatesRef.current;
          const targetTemplateId =
            allTpls.find((t) => t.id === matched.defaultTemplateId)?.id ??
            allTpls.find(
              (t) => !t.id.startsWith('machine-tpl-') && t.applicableAreas.includes(matched.area)
            )?.id;
          navigate(
            targetTemplateId ? `/audit/${matched.id}/${targetTemplateId}` : `/audit/${matched.id}`
          );
          return;
        }

        setScanBanner({
          type: 'success',
          text: `Código QR reconocido: ${matched.code} (${matched.name})`,
        });
      } else {
        setScanBanner({
          type: 'error',
          text: `Código "${code}" no registrado. Selecciona tu máquina manualmente debajo o avisa a tu Supervisor.`,
        });
      }
    },
    [stopCamera, navigate]
  );

  const startRearCamera = useCallback(async () => {
    setCameraError(null);
    setScanBanner(null);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        'Cámara no disponible en este dispositivo o navegador. Selecciona tu máquina manualmente debajo.'
      );
      return;
    }

    await stopCamera();
    if (!isMountedRef.current) return;

    try {
      const qrScanner = new Html5Qrcode(READER_ELEMENT_ID, { verbose: false });
      scannerRef.current = qrScanner;

      await qrScanner.start(
        { facingMode: 'environment' },
        {
          fps: 10,
          qrbox: { width: 220, height: 220 },
          aspectRatio: 1.333,
        },
        (decodedText) => {
          void lookupAssetByCode(decodedText);
        },
        () => {
          // Ignore per-frame misses
        }
      );

      if (!isMountedRef.current) {
        try {
          if (qrScanner.isScanning) await qrScanner.stop();
          qrScanner.clear();
        } catch {
          // Ignore unmount race cleanup
        }
        return;
      }
      setCameraActive(true);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'No se pudo acceder a la cámara trasera.';
      if (isMountedRef.current) {
        setCameraActive(false);
        setCameraError(
          `No se pudo abrir la cámara trasera (${message}). Selecciona tu máquina manualmente debajo.`
        );
      }
    }
  }, [lookupAssetByCode, stopCamera]);

  useEffect(() => {
    isMountedRef.current = true;
    void startRearCamera();
    return () => {
      isMountedRef.current = false;
      void stopCamera();
    };
  }, [startRearCamera, stopCamera]);

  const filteredAssets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return assets.filter((a) => {
      const matchArea = selectedArea === 'Todas' || a.area === selectedArea;
      const matchQuery =
        !q ||
        a.code.toLowerCase().includes(q) ||
        a.name.toLowerCase().includes(q) ||
        a.model.toLowerCase().includes(q);
      return matchArea && matchQuery;
    });
  }, [assets, selectedArea, searchQuery]);

  const selectedMachineTemplate = useMemo(() => {
    if (!selectedAsset) return null;
    return (
      templates.find((t) => t.id === selectedAsset.defaultTemplateId) ??
      templates.find(
        (t) => !t.id.startsWith('machine-tpl-') && t.applicableAreas.includes(selectedAsset.area)
      ) ??
      null
    );
  }, [selectedAsset, templates]);

  const statusBadge = (status: Asset['status']) =>
    status === 'Operativa'
      ? 'bg-[#74B85B]/15 border-[#74B85B]/40 text-[#2b6318] dark:text-[#74B85B]'
      : status === 'Advertencia'
        ? 'bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#92400e] dark:text-amber-300'
        : 'bg-[#E05252]/15 border-[#E05252]/40 text-[#b52b2b] dark:text-red-300';

  const handleLaunchMachineTpm = (asset: Asset) => {
    const tplId =
      templates.find((t) => t.id === asset.defaultTemplateId)?.id ??
      templates.find(
        (t) => !t.id.startsWith('machine-tpl-') && t.applicableAreas.includes(asset.area)
      )?.id;
    navigate(tplId ? `/audit/${asset.id}/${tplId}` : `/audit/${asset.id}`);
  };

  return (
    <div className="space-y-6">
      {/* Steel-Blue Corporate Sub-Header */}
      <section className="-mx-3.5 sm:-mx-6 -mt-4 sm:-mt-6 px-4 sm:px-6 py-4 bg-[#C2D6E2] dark:bg-slate-800 border-b border-slate-300/80 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-[#0E2A47] dark:text-white tracking-tight">
            {isSupervisor
              ? 'Escáner QR & Estación iGo&Tell'
              : `Hola, ${user?.name.split(' ')[0] ?? 'Maquinista'} — Escanea tu Máquina`}
          </h1>
          <p className="text-xs sm:text-sm font-bold text-[#0E2A47]/80 dark:text-slate-300">
            {isSupervisor
              ? 'Escanea el código QR de cualquier equipo para iniciar TPM o reporte Andon.'
              : 'Escanea el código QR de la máquina o selecciónala manualmente abajo para abrir los pasos de tu TPM.'}
          </p>
        </div>
        {user && (
          <span className="px-3 py-1.5 rounded-xl bg-white/90 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-extrabold text-[#0E2A47] dark:text-slate-200 self-start sm:self-auto">
            #{user.employeeNumber} · {user.shift}
          </span>
        )}
      </section>

      {/* Top Row: Rear Camera QR Scanner + Direct TPM Launcher / iGo&Tell Mosaic (2-col on Tablet+) */}
      <section className="grid grid-cols-1 md:grid-cols-12 gap-5">
        {/* Left: Live html5-qrcode Rear Camera */}
        <div className="md:col-span-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden flex flex-col justify-between">
          <div className="h-1.5 bg-[#92C020]" />
          <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between gap-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wider text-[#2E75B6] dark:text-cyan-400 flex items-center gap-1.5">
                <Camera className="w-4 h-4" />
                Paso 1 · Escanear QR de Máquina
              </span>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border ${
                  cameraActive
                    ? 'bg-[#74B85B]/15 border-[#74B85B]/40 text-[#2b6318] dark:text-[#74B85B]'
                    : 'bg-[#ECEFF1] dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                }`}
              >
                {cameraActive ? 'Cámara activa' : 'En espera'}
              </span>
            </div>

            <div className="relative rounded-xl bg-slate-950 border border-slate-300 dark:border-slate-800 min-h-60 overflow-hidden flex items-center justify-center">
              <div id={READER_ELEMENT_ID} className="w-full h-full min-h-60" />

              {/* Focus Box Overlay */}
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="relative w-48 h-48">
                  <div className="absolute top-0 left-0 w-7 h-7 border-t-4 border-l-4 border-[#92C020] rounded-tl-lg" />
                  <div className="absolute top-0 right-0 w-7 h-7 border-t-4 border-r-4 border-[#92C020] rounded-tr-lg" />
                  <div className="absolute bottom-0 left-0 w-7 h-7 border-b-4 border-l-4 border-[#92C020] rounded-bl-lg" />
                  <div className="absolute bottom-0 right-0 w-7 h-7 border-b-4 border-r-4 border-[#92C020] rounded-br-lg" />
                  {cameraActive && (
                    <div className="absolute inset-x-2 top-2 bottom-2 overflow-hidden">
                      <div className="h-0.5 w-full bg-[#92C020] shadow-[0_0_12px_#92C020] animate-scanline" />
                    </div>
                  )}
                </div>
              </div>

              {!cameraActive && (
                <div className="absolute inset-0 bg-[#0E2A47]/92 flex flex-col items-center justify-center p-5 text-center">
                  <QrCode className="w-12 h-12 text-[#C2D6E2] mb-3" />
                  <p className="text-sm font-extrabold text-white">
                    Apunta al código QR físico de tu máquina
                  </p>
                  <p className="text-xs text-[#C2D6E2] mt-1 max-w-xs">
                    {cameraError ?? 'Al detectar el QR se abrirán automáticamente los pasos del TPM.'}
                  </p>
                </div>
              )}
            </div>

            {scanBanner && (
              <div
                className={`rounded-xl border px-3.5 py-2.5 text-xs sm:text-sm font-bold flex items-center gap-2 ${
                  scanBanner.type === 'success'
                    ? 'bg-[#74B85B]/15 border-[#74B85B]/50 text-[#2b6318] dark:text-[#98db7f]'
                    : 'bg-[#E05252]/15 border-[#E05252]/50 text-[#b52b2b] dark:text-red-300'
                }`}
              >
                {scanBanner.type === 'success' ? (
                  <Sparkles className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                <span>{scanBanner.text}</span>
              </div>
            )}

            <div>
              {cameraActive ? (
                <button
                  type="button"
                  onClick={() => void stopCamera()}
                  className="w-full min-h-12 px-4 rounded-xl bg-[#E05252] hover:bg-[#c84343] text-white font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                  <CameraOff className="w-4 h-4" />
                  <span>Pausar Cámara</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void startRearCamera()}
                  className="w-full min-h-12 px-4 rounded-xl bg-[#2E75B6] hover:bg-[#235d94] text-white font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                  <span>Activar Cámara Trasera</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Right: Direct Machine TPM Preview & Giant Launch Button + 2x3 Mosaic */}
        <div className="md:col-span-7 space-y-5">
          {selectedAsset && (
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
              <div className="px-4 sm:px-5 py-3.5 bg-[#C2D6E2] dark:bg-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#0E2A47]/75 dark:text-slate-400">
                    Paso 2 · Máquina Seleccionada
                  </p>
                  <h2 className="text-lg sm:text-xl font-black text-[#0E2A47] dark:text-white leading-tight">
                    {selectedAsset.code} — {selectedAsset.name}
                  </h2>
                </div>
                <span
                  className={`px-3 py-1 rounded-lg border text-xs font-extrabold bg-white/85 dark:bg-slate-900 ${statusBadge(
                    selectedAsset.status
                  )}`}
                >
                  {selectedAsset.status}
                </span>
              </div>

              <div className="p-4 sm:p-5 space-y-4">
                {/* Preview of exact TPM steps configured by Leader for this machine */}
                {selectedMachineTemplate && (
                  <div className="rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-xs font-extrabold uppercase tracking-wider text-[#2E75B6] dark:text-cyan-400 flex items-center gap-1.5">
                        <ClipboardCheck className="w-4 h-4" />
                        {selectedMachineTemplate.name}
                      </span>
                      <span className="text-xs font-bold text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" />
                        {selectedMachineTemplate.items.length} pasos a revisar
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {selectedMachineTemplate.items.slice(0, 6).map((pt) => (
                        <span
                          key={pt.id}
                          className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-bold text-[#0E2A47] dark:text-slate-200"
                        >
                          {pt.order}. {pt.title}
                        </span>
                      ))}
                      {selectedMachineTemplate.items.length > 6 && (
                        <span className="px-2.5 py-1 rounded-lg bg-[#C2D6E2]/70 dark:bg-slate-800 text-xs font-extrabold text-[#0E2A47] dark:text-slate-300">
                          +{selectedMachineTemplate.items.length - 6} pasos más
                        </span>
                      )}
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => handleLaunchMachineTpm(selectedAsset)}
                  className="w-full min-h-16 px-6 rounded-xl bg-[#92C020] hover:brightness-95 active:scale-[0.99] text-[#0E2A47] font-black text-base sm:text-lg shadow-sm flex items-center justify-center gap-2.5 transition-all cursor-pointer"
                >
                  <Play className="w-6 h-6 fill-current" />
                  <span>Iniciar TPM de {selectedAsset.name}</span>
                  <ArrowRight className="w-5 h-5" />
                </button>
              </div>
            </div>
          )}

          {selectedAsset && <StationQuickGrid asset={selectedAsset} />}
        </div>
      </section>

      {/* Manual Asset Selector (Always visible for machinists & supervisors) */}
      <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm p-4 sm:p-5 space-y-4">
        <div>
          <h2 className="text-base sm:text-lg font-extrabold text-[#0E2A47] dark:text-white">
            Seleccionar Máquina Manualmente
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Si el código QR está manchado o prefieres elegir manualmente, toca tu máquina para abrir su TPM.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar máquina (ej. GROB 1, MACH-CNC-01)..."
              className="w-full min-h-12 pl-4 pr-11 rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-300 dark:border-slate-800 focus:border-[#2E75B6] text-sm text-[#0E2A47] dark:text-white placeholder:text-slate-500 outline-none"
            />
            <Search className="w-5 h-5 text-[#2E75B6] dark:text-slate-500 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>

          <div className="flex items-center gap-2 overflow-x-auto pb-1 sm:pb-0">
            {AREAS.map((area) => (
              <button
                key={area}
                type="button"
                onClick={() => setSelectedArea(area)}
                className={`min-h-12 px-4 rounded-xl text-xs sm:text-sm font-extrabold whitespace-nowrap transition-colors border cursor-pointer ${
                  selectedArea === area
                    ? 'bg-[#2E75B6] border-[#2E75B6] text-white'
                    : 'bg-[#ECEFF1] dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-[#0E2A47] dark:text-slate-400 hover:bg-[#C2D6E2]'
                }`}
              >
                {area}
              </button>
            ))}
          </div>
        </div>

        {filteredAssets.length === 0 ? (
          <div className="rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-8 text-center space-y-2">
            <Cpu className="w-10 h-10 text-[#2E75B6] mx-auto" />
            <p className="text-sm font-extrabold text-[#0E2A47] dark:text-white">
              {assets.length === 0
                ? 'Aún no hay máquinas registradas en planta'
                : 'Ninguna máquina coincide con tu búsqueda'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {assets.length === 0
                ? isSupervisor
                  ? 'Ve a Admin → Máquinas & TPM para dar de alta tus máquinas (ej. GROB 1) y definir sus puntos a revisar.'
                  : 'Solicita a tu Supervisor / Líder que agregue las máquinas en Admin.'
                : 'Prueba limpiando el buscador o seleccionando "Todas" las áreas.'}
            </p>
          </div>
        ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {filteredAssets.map((asset) => {
            const isSelected = asset.id === selectedAsset?.id;
            const machineTpl = templates.find((t) => t.id === asset.defaultTemplateId);
            return (
              <div
                key={asset.id}
                onClick={() => {
                  setSelectedAsset(asset);
                  setScanBanner(null);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className={`p-4 rounded-xl border-2 text-left transition-all cursor-pointer flex flex-col justify-between gap-3 ${
                  isSelected
                    ? 'bg-[#C2D6E2]/45 border-[#2E75B6] dark:bg-[#2E75B6]/20 dark:border-[#2E75B6]'
                    : 'bg-[#ECEFF1]/60 border-slate-200 hover:border-[#4F7CAC] dark:bg-slate-950 dark:border-slate-800 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="font-mono text-xs font-extrabold text-[#2E75B6] dark:text-cyan-400">
                      {asset.code}
                    </span>
                    <h3 className="text-base font-extrabold text-[#0E2A47] dark:text-white mt-0.5">
                      {asset.name}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1 mt-0.5">
                      <MapPin className="w-3 h-3" />
                      {asset.area}
                    </p>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-md border text-[11px] font-extrabold shrink-0 ${statusBadge(
                      asset.status
                    )}`}
                  >
                    {asset.status}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1">
                    <Cpu className="w-3.5 h-3.5" />
                    {machineTpl ? `${machineTpl.items.length} pasos TPM` : `Último: ${asset.lastAuditAt}`}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleLaunchMachineTpm(asset);
                    }}
                    className="min-h-10 px-3.5 rounded-lg bg-[#2E75B6] hover:bg-[#235d94] text-white text-xs font-extrabold flex items-center gap-1 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Hacer TPM</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        )}
      </section>
    </div>
  );
};
