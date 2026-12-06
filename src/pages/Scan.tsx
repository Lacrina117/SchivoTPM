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
  History,
  Image as ImageIcon,
  MapPin,
  OctagonAlert,
  Play,
  QrCode,
  Search,
  Sparkles,
} from 'lucide-react';
import { useGemba } from '../context/GembaContext';
import { useAuth } from '../context/AuthContext';
import { offlineDb } from '../lib/offlineDb';
import { StationQuickGrid } from '../components/StationQuickGrid';
import { MachineWarmupStatusCard } from '../components/MachineWarmupStatusCard';
import { qrPayloadSchema } from '../utils/validationSchemas';
import {
  PLANT_AREAS,
  getAssetActiveFaultText,
  getAssetStatusDisplay,
  getWarmupRequirementLabel,
  isAssetInWarmup,
  isAssetMechanicalFault,
  isAssetPlantStopped,
  isAssetStopped,
  resolveAssetTemplateId,
  type Asset,
  type PlantArea,
} from '../types';

const READER_ELEMENT_ID = 'gembaflow-qr-reader';

function normalizeScannedCode(rawText: string): string {
  const parsed = qrPayloadSchema.safeParse(rawText);
  const safeRaw = parsed.success ? parsed.data : rawText.slice(0, 200).trim();
  const cleaned = safeRaw.replace(/^gf:\/\//i, '');
  const parts = cleaned.split('/').filter(Boolean);
  const candidate = parts.length > 0 ? parts[parts.length - 1] : cleaned;
  return candidate.replace(/[^a-zA-Z0-9._\-\s]/g, '').trim().toUpperCase().slice(0, 64);
}

export const Scan: React.FC = () => {
  const navigate = useNavigate();
  const { user, isSupervisor, isSuperAdmin, canViewMachineHistory } = useAuth();
  const { assets: allAssets, templates, findings } = useGemba();
  const canBrowseAllDepts = isSuperAdmin || user?.department === 'Mantenimiento';

  const assets = useMemo(
    () =>
      canBrowseAllDepts
        ? allAssets
        : allAssets.filter(
            (a) => (a.department ?? 'Maquinado') === (user?.department ?? 'Maquinado')
          ),
    [allAssets, canBrowseAllDepts, user?.department]
  );

  const availableAreas = useMemo<('Todas' | PlantArea)[]>(
    () => ['Todas', ...Array.from(new Set<PlantArea>([...PLANT_AREAS, ...assets.map((a) => a.area)]))],
    [assets]
  );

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
  const scanSessionRef = useRef(0);
  const isStartingRef = useRef(false);
  const lastDecodedRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const isMountedRef = useRef(true);
  const assetsRef = useRef(assets);
  const templatesRef = useRef(templates);
  const findingsRef = useRef(findings);
  const isSupervisorRef = useRef(isSupervisor);
  const canViewHistoryRef = useRef(canViewMachineHistory);
  const canBrowseAllDeptsRef = useRef(canBrowseAllDepts);
  const userDeptRef = useRef(user?.department ?? 'Maquinado');

  useEffect(() => {
    assetsRef.current = assets;
  }, [assets]);

  useEffect(() => {
    templatesRef.current = templates;
  }, [templates]);

  useEffect(() => {
    findingsRef.current = findings;
  }, [findings]);

  useEffect(() => {
    isSupervisorRef.current = isSupervisor;
    canViewHistoryRef.current = canViewMachineHistory;
    canBrowseAllDeptsRef.current = canBrowseAllDepts;
    userDeptRef.current = user?.department ?? 'Maquinado';
  }, [isSupervisor, canViewMachineHistory, canBrowseAllDepts, user?.department]);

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
    scanSessionRef.current += 1;
    const instance = scannerRef.current;
    scannerRef.current = null;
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

      const dbAssets = (await offlineDb.assets.toArray()).filter((a) => a.isActive !== false);
      const rawSource = dbAssets.length > 0 ? dbAssets : assetsRef.current;
      const sourceList = canBrowseAllDeptsRef.current
        ? rawSource
        : rawSource.filter((a) => (a.department ?? 'Maquinado') === userDeptRef.current);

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

        // Stopped or warming-up machine = EXEMPT from TPM. Show clear notice instead of launching checklist.
        if (isAssetPlantStopped(matched)) {
          setScanBanner({
            type: 'error',
            text: `Máquina detenida por falla eléctrica general en planta. Esperando restablecimiento de energía.`,
          });
          return;
        }
        if (isAssetInWarmup(matched)) {
          setScanBanner({
            type: 'error',
            text: `${matched.name} en estado En Warm-Up (${getWarmupRequirementLabel(matched.warmupRequirement)}). Confirma cuando termine el calentamiento para empezar a maquinar.`,
          });
          return;
        }
        if (isAssetMechanicalFault(matched)) {
          const openForMachine = findingsRef.current.filter(
            (f) =>
              f.assetId === matched.id &&
              f.status !== 'Resuelto' &&
              (f.status as string) !== 'Cerrado'
          );
          const faultText = getAssetActiveFaultText(matched, openForMachine);
          setScanBanner({
            type: 'error',
            text: `Máquina detenida por falla: ${faultText} — Exenta de TPM hasta su liberación.`,
          });
          return;
        }

        // For standard operators (without technical history access): scanning QR opens TPM immediately!
        // Supervisors and Mantenimiento stay on the machine card so they can choose TPM or "Historial de Máquina".
        if (!canViewHistoryRef.current) {
          const allTpls = templatesRef.current;
          const assignedTplId = resolveAssetTemplateId(matched);
          const targetTemplateId =
            allTpls.find((t) => t.id === assignedTplId)?.id ??
            allTpls.find(
              (t) =>
                !t.id.startsWith('machine-tpl-') &&
                (t.department ?? 'Maquinado') === (matched.department ?? 'Maquinado') &&
                t.applicableAreas.includes(matched.area)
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
          text: `Código "${code}" no registrado en tu departamento. Selecciona tu máquina manualmente debajo o avisa a tu Supervisor.`,
        });
      }
    },
    [stopCamera, navigate]
  );

  const startRearCamera = useCallback(async () => {
    if (isStartingRef.current) return;
    setCameraError(null);
    setScanBanner(null);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        'Cámara no disponible en este dispositivo o navegador. Selecciona tu máquina manualmente debajo.'
      );
      return;
    }

    isStartingRef.current = true;
    await stopCamera();
    const mySessionId = ++scanSessionRef.current;
    if (!isMountedRef.current) {
      isStartingRef.current = false;
      return;
    }

    let qrScanner: Html5Qrcode | null = null;
    try {
      qrScanner = new Html5Qrcode(READER_ELEMENT_ID, { verbose: false });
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

      // Guard against StrictMode double-mount or unmount while start() was pending
      if (!isMountedRef.current || mySessionId !== scanSessionRef.current) {
        try {
          if (qrScanner.isScanning) await qrScanner.stop();
          qrScanner.clear();
        } catch {
          // Ignore unmount race cleanup
        }
        if (scannerRef.current === qrScanner) {
          scannerRef.current = null;
        }
        return;
      }
      setCameraActive(true);
    } catch (err) {
      if (scannerRef.current === qrScanner) {
        scannerRef.current = null;
      }
      const message =
        err instanceof Error ? err.message : 'No se pudo acceder a la cámara trasera.';
      if (isMountedRef.current && mySessionId === scanSessionRef.current) {
        setCameraActive(false);
        setCameraError(
          message === 'No se pudo acceder a la cámara trasera.'
            ? 'No se pudo acceder a la cámara trasera. Selecciona tu máquina manualmente.'
            : `No se pudo abrir la cámara trasera (${message}). Selecciona tu máquina manualmente.`
        );
      }
    } finally {
      isStartingRef.current = false;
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
    const assignedId = resolveAssetTemplateId(selectedAsset);
    return (
      templates.find((t) => t.id === assignedId) ??
      templates.find(
        (t) =>
          !t.id.startsWith('machine-tpl-') &&
          (t.department ?? 'Maquinado') === (selectedAsset.department ?? 'Maquinado') &&
          t.applicableAreas.includes(selectedAsset.area)
      ) ??
      null
    );
  }, [selectedAsset, templates]);

  const statusBadge = (status: Asset['status']) =>
    status === 'Operativa'
      ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
      : status === 'Advertencia' || status === 'En Warm-Up'
        ? 'bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/25 text-amber-800 dark:text-amber-300'
        : 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/25 text-rose-700 dark:text-rose-300';

  const handleLaunchMachineTpm = (asset: Asset) => {
    if (isAssetPlantStopped(asset)) {
      setSelectedAsset(asset);
      setScanBanner({
        type: 'error',
        text: 'Máquina detenida por falla eléctrica general en planta. Esperando restablecimiento de energía.',
      });
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (isAssetInWarmup(asset)) {
      setSelectedAsset(asset);
      setScanBanner({
        type: 'error',
        text: `${asset.name} está en Warm-Up. Confirma "Warm-Up terminado — Empezar a maquinar" para habilitar el equipo.`,
      });
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (isAssetStopped(asset)) {
      const openForMachine = findings.filter(
        (f) =>
          f.assetId === asset.id &&
          f.status !== 'Resuelto' &&
          (f.status as string) !== 'Cerrado'
      );
      setSelectedAsset(asset);
      setScanBanner({
        type: 'error',
        text: `Máquina detenida por falla: ${getAssetActiveFaultText(asset, openForMachine)} — Exenta de TPM hasta su liberación.`,
      });
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const assignedId = resolveAssetTemplateId(asset);
    const tplId =
      templates.find((t) => t.id === assignedId)?.id ??
      templates.find(
        (t) =>
          !t.id.startsWith('machine-tpl-') &&
          (t.department ?? 'Maquinado') === (asset.department ?? 'Maquinado') &&
          t.applicableAreas.includes(asset.area)
      )?.id;
    navigate(tplId ? `/audit/${asset.id}/${tplId}` : `/audit/${asset.id}`);
  };

  return (
    <div className="space-y-6">
      {/* Editorial Page Header */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-5 border-b border-slate-200/80 dark:border-slate-800/80">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-[-0.025em]">
            {isSupervisor
              ? 'Escáner QR & Estaciones'
              : `Hola, ${user?.name.split(' ')[0] ?? 'Maquinista'} — Escanea tu máquina`}
          </h1>
          <p className="text-xs sm:text-[13px] text-slate-500 dark:text-slate-400 mt-1">
            {isSupervisor
              ? 'Escanea el código QR de cualquier equipo para iniciar TPM o consultar su expediente.'
              : 'Apunta al código QR de la máquina o selecciónala manualmente para abrir tu TPM.'}
          </p>
        </div>
        {user && (
          <span className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 self-start sm:self-auto">
            <span className="font-mono font-semibold text-slate-900 dark:text-white">
              #{user.employeeNumber}
            </span>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span>{user.shift}</span>
          </span>
        )}
      </section>

      {/* Balanced 2-Column Workspace: Left Camera Scanner | Right Machine Preview or Manual Selector */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Live html5-qrcode Rear Camera */}
        <div className="lg:col-span-5 rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Camera className="w-4 h-4 text-slate-400" />
              Escanear QR de máquina
            </span>
            <span
              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium border ${
                cameraActive
                  ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-50 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  cameraActive ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                }`}
              />
              {cameraActive ? 'Cámara activa' : 'En espera'}
            </span>
          </div>

          <div className="relative rounded-lg bg-[#091626] border border-slate-200/90 dark:border-slate-800 min-h-64 overflow-hidden flex items-center justify-center">
            <div id={READER_ELEMENT_ID} className="w-full h-full min-h-64" />

            {/* Precision Reticle Overlay */}
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="relative w-44 h-44">
                <div className="absolute top-0 left-0 w-6 h-6 border-t-2 border-l-2 border-[#92C020] rounded-tl-md" />
                <div className="absolute top-0 right-0 w-6 h-6 border-t-2 border-r-2 border-[#92C020] rounded-tr-md" />
                <div className="absolute bottom-0 left-0 w-6 h-6 border-b-2 border-l-2 border-[#92C020] rounded-bl-md" />
                <div className="absolute bottom-0 right-0 w-6 h-6 border-b-2 border-r-2 border-[#92C020] rounded-br-md" />
                {cameraActive && (
                  <div className="absolute inset-x-2 top-2 bottom-2 overflow-hidden">
                    <div className="h-0.5 w-full bg-[#92C020] shadow-[0_0_10px_#92C020] animate-scanline" />
                  </div>
                )}
              </div>
            </div>

            {!cameraActive && (
              <div className="absolute inset-0 bg-[#091626]/94 bg-precision-grid flex flex-col items-center justify-center p-6 text-center">
                <QrCode className="w-10 h-10 text-slate-300 mb-3 stroke-[1.75]" />
                <p className="text-sm font-semibold text-white">
                  Apunta al código QR físico de tu máquina
                </p>
                <p className="text-xs text-slate-400 mt-1.5 max-w-xs leading-relaxed">
                  {cameraError ?? 'Al detectar el QR se abrirán automáticamente los pasos del TPM.'}
                </p>
              </div>
            )}
          </div>

          {scanBanner && (
            <div
              className={`rounded-lg border px-3.5 py-2.5 text-xs font-medium flex items-center gap-2 ${
                scanBanner.type === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/25 text-emerald-800 dark:text-emerald-300'
                  : 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/25 text-rose-700 dark:text-rose-300'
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
                className="w-full h-10 px-4 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <CameraOff className="w-4 h-4" />
                <span>Pausar Cámara</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void startRearCamera()}
                className="w-full h-10 px-4 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <Camera className="w-4 h-4" />
                <span>Activar Cámara Trasera</span>
              </button>
            )}
          </div>
        </div>

        {/* Right: Selected Machine Detail + Manual Selector (never leaves blank space) */}
        <div className="lg:col-span-7 space-y-5">
          {selectedAsset && (
            <div className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Máquina seleccionada
                  </p>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white tracking-tight mt-0.5">
                    <span className="font-mono text-[#0E2A47] dark:text-sky-400 mr-2">
                      {selectedAsset.code}
                    </span>
                    {selectedAsset.name}
                  </h2>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-md border text-xs font-semibold ${statusBadge(
                    selectedAsset.status
                  )}`}
                >
                  {getAssetStatusDisplay(selectedAsset.status)}
                </span>
              </div>

              <div className="p-5 space-y-4">
                {isAssetPlantStopped(selectedAsset) || isAssetInWarmup(selectedAsset) ? (
                  <MachineWarmupStatusCard
                    asset={selectedAsset}
                    onWarmupCompleted={({ machineName, totalDowntimeLabel }) => {
                      setScanBanner({
                        type: 'success',
                        text: `Warm-Up completado en ${machineName} — Máquina en Operativa${
                          totalDowntimeLabel ? ` (Tiempo muerto total: ${totalDowntimeLabel})` : ''
                        }.`,
                      });
                    }}
                  />
                ) : isAssetStopped(selectedAsset) ? (
                  <div className="rounded-xl bg-rose-50 dark:bg-rose-950/35 border-2 border-rose-400 dark:border-rose-500/60 p-4 space-y-2.5">
                    <div className="flex items-start gap-3">
                      <div className="w-10 h-10 rounded-lg bg-rose-600 text-white flex items-center justify-center shrink-0">
                        <OctagonAlert className="w-5 h-5" />
                      </div>
                      <div className="min-w-0 space-y-1">
                        <p className="text-xs font-extrabold uppercase tracking-wider text-rose-700 dark:text-rose-300">
                          Fuera de Servicio · Exenta de TPM
                        </p>
                        <p className="text-sm sm:text-base font-bold text-rose-900 dark:text-white leading-snug">
                          Máquina detenida por falla:{' '}
                          {getAssetActiveFaultText(
                            selectedAsset,
                            findings.filter(
                              (f) =>
                                f.assetId === selectedAsset.id &&
                                f.status !== 'Resuelto' &&
                                (f.status as string) !== 'Cerrado'
                            )
                          )}
                        </p>
                        <p className="text-xs text-rose-700/90 dark:text-rose-200/80 leading-relaxed">
                          No se requiere realizar checklist TPM mientras la máquina permanezca detenida.
                          Se reincorporará automáticamente al resolver el hallazgo y darla de alta a
                          estado Operativa.
                        </p>
                      </div>
                    </div>
                  </div>
                ) : (
                  selectedMachineTemplate && (
                    <div className="rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 p-4 space-y-2.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                          <ClipboardCheck className="w-4 h-4 text-[#0E2A47] dark:text-sky-400" />
                          {selectedMachineTemplate.name}
                        </span>
                        <span className="text-xs text-slate-500 dark:text-slate-400 inline-flex items-center gap-2">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5" />
                            {selectedMachineTemplate.items.length} pasos
                          </span>
                          {selectedMachineTemplate.items.some((pt) => Boolean(pt.referenceImageUrl)) && (
                            <span className="inline-flex items-center gap-1 text-[#0E2A47] dark:text-sky-400 font-semibold">
                              <ImageIcon className="w-3.5 h-3.5" />
                              {
                                selectedMachineTemplate.items.filter((pt) =>
                                  Boolean(pt.referenceImageUrl)
                                ).length
                              }{' '}
                              ref.
                            </span>
                          )}
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {selectedMachineTemplate.items.slice(0, 6).map((pt) => (
                          <span
                            key={pt.id}
                            className="px-2.5 py-1 rounded-md bg-white dark:bg-[#0F1928] border border-slate-200/80 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300"
                          >
                            <span className="font-mono text-slate-400 mr-1">{pt.order}.</span>
                            {pt.title}
                          </span>
                        ))}
                        {selectedMachineTemplate.items.length > 6 && (
                          <span className="px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300">
                            +{selectedMachineTemplate.items.length - 6} pasos más
                          </span>
                        )}
                      </div>
                    </div>
                  )
                )}

                <div className={canViewMachineHistory ? 'grid grid-cols-1 sm:grid-cols-2 gap-2.5' : ''}>
                  {isAssetPlantStopped(selectedAsset) || isAssetInWarmup(selectedAsset) ? (
                    <div className="h-12 px-4 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 text-center">
                      <span>
                        {isAssetInWarmup(selectedAsset)
                          ? 'Confirma el término de Warm-Up arriba para maquinar'
                          : 'Equipo bloqueado por paro eléctrico de planta'}
                      </span>
                    </div>
                  ) : isAssetStopped(selectedAsset) ? (
                    <button
                      type="button"
                      onClick={() => navigate('/tickets')}
                      className="w-full h-12 px-5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold text-sm sm:text-[15px] flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <OctagonAlert className="w-4 h-4" />
                      <span>Ver Hallazgo en Mantenimiento</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleLaunchMachineTpm(selectedAsset)}
                      className="w-full h-12 px-5 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white font-semibold text-sm sm:text-[15px] flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <Play className="w-4 h-4 fill-current text-[#92C020] dark:text-white" />
                      <span>Iniciar TPM de {selectedAsset.name}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  )}

                  {canViewMachineHistory && (
                    <button
                      type="button"
                      onClick={() => navigate(`/maquina/${selectedAsset.id}/historial`)}
                      className="w-full h-12 px-5 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-[#0E2A47]/25 dark:border-sky-500/40 text-[#0E2A47] dark:text-sky-300 font-semibold text-sm sm:text-[15px] flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <History className="w-4 h-4" />
                      <span>Historial de Máquina</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {selectedAsset && <StationQuickGrid key={selectedAsset.id} asset={selectedAsset} />}

          {/* Manual Asset Selector sits right here when no asset is selected, or cleanly below */}
          <section className="rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-5 space-y-4">
            <div>
              <h2 className="text-[15px] font-bold text-slate-900 dark:text-white tracking-tight">
                Seleccionar Máquina Manualmente
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Si el código QR está dañado o prefieres elegir manualmente, selecciona tu equipo.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar máquina o código..."
                  className="w-full h-9 pl-9 pr-3 rounded-lg bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] text-xs sm:text-[13px] text-slate-900 dark:text-white placeholder:text-slate-400 outline-none transition-colors"
                />
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 sm:pb-0">
                {availableAreas.map((area) => (
                  <button
                    key={area}
                    type="button"
                    onClick={() => setSelectedArea(area)}
                    className={`h-9 px-3 rounded-lg text-xs font-medium whitespace-nowrap transition-colors border cursor-pointer ${
                      selectedArea === area
                        ? 'bg-[#0E2A47] border-[#0E2A47] text-white dark:bg-[#2E75B6] dark:border-[#2E75B6] font-semibold'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {area}
                  </button>
                ))}
              </div>
            </div>

            {filteredAssets.length === 0 ? (
              <div className="rounded-lg bg-slate-50/80 dark:bg-slate-900/50 border border-dashed border-slate-200 dark:border-slate-800 p-8 text-center space-y-2">
                <Cpu className="w-8 h-8 text-slate-400 mx-auto stroke-[1.75]" />
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  {assets.length === 0
                    ? 'Aún no hay máquinas registradas en planta'
                    : 'Ninguna máquina coincide con tu búsqueda'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                  {assets.length === 0
                    ? isSupervisor
                      ? 'Ve a Admin → Máquinas & TPM para dar de alta tus máquinas (ej. GROB 1) y definir sus puntos a revisar.'
                      : 'Solicita a tu Supervisor / Líder que agregue las máquinas en Admin.'
                    : 'Prueba limpiando el buscador o seleccionando "Todas" las áreas.'}
                </p>
                {assets.length === 0 && isSupervisor && (
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() => navigate('/admin')}
                      className="h-9 px-4 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white text-xs font-semibold cursor-pointer transition-colors"
                    >
                      Ir a Administración
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {filteredAssets.map((asset) => {
                  const isSelected = asset.id === selectedAsset?.id;
                  const plantStopped = isAssetPlantStopped(asset);
                  const inWarmup = isAssetInWarmup(asset);
                  const stopped = isAssetStopped(asset);
                  const openForMachine =
                    stopped && !plantStopped && !inWarmup
                      ? findings.filter(
                          (f) =>
                            f.assetId === asset.id &&
                            f.status !== 'Resuelto' &&
                            (f.status as string) !== 'Cerrado'
                        )
                      : [];
                  const faultSummary = stopped
                    ? getAssetActiveFaultText(asset, openForMachine)
                    : null;
                  const machineTpl = templates.find(
                    (t) => t.id === resolveAssetTemplateId(asset)
                  );
                  return (
                    <div
                      key={asset.id}
                      onClick={() => {
                        setSelectedAsset(asset);
                        setScanBanner(null);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className={`p-3.5 rounded-lg border text-left transition-colors cursor-pointer flex flex-col justify-between gap-3 ${
                        inWarmup
                          ? 'bg-amber-50/70 border-amber-400 dark:bg-amber-950/25 dark:border-amber-500/55'
                          : stopped
                            ? 'bg-rose-50/50 border-rose-300 dark:bg-rose-950/20 dark:border-rose-500/45'
                            : isSelected
                              ? 'bg-slate-50 border-[#0E2A47] dark:bg-slate-800/80 dark:border-[#2E75B6] ring-1 ring-[#0E2A47]/15'
                              : 'bg-white border-slate-200/90 hover:border-slate-300 dark:bg-slate-900/50 dark:border-slate-800 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-mono text-[11px] font-semibold text-[#0E2A47] dark:text-sky-400">
                            {asset.code}
                          </span>
                          <h3 className="text-sm font-bold text-slate-900 dark:text-white mt-0.5 truncate">
                            {asset.name}
                          </h3>
                          <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1 mt-0.5">
                            <MapPin className="w-3 h-3" />
                            {asset.area}
                          </p>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-md border text-[11px] font-medium shrink-0 ${statusBadge(
                            asset.status
                          )}`}
                        >
                          {getAssetStatusDisplay(asset.status)}
                        </span>
                      </div>

                      {inWarmup ? (
                        <p className="text-[11px] font-semibold text-amber-900 dark:text-amber-200 line-clamp-2 bg-amber-100/80 dark:bg-amber-950/50 rounded-md px-2.5 py-1.5 border border-amber-300/80 dark:border-amber-500/35">
                          {getWarmupRequirementLabel(asset.warmupRequirement)}
                        </p>
                      ) : plantStopped ? (
                        <p className="text-[11px] font-semibold text-rose-700 dark:text-rose-300 line-clamp-2 bg-rose-100/70 dark:bg-rose-950/40 rounded-md px-2.5 py-1.5 border border-rose-200/80 dark:border-rose-500/30">
                          Paro por falla eléctrica general en planta
                        </p>
                      ) : (
                        stopped &&
                        faultSummary && (
                          <p className="text-[11px] font-semibold text-rose-700 dark:text-rose-300 line-clamp-2 bg-rose-100/70 dark:bg-rose-950/40 rounded-md px-2.5 py-1.5 border border-rose-200/80 dark:border-rose-500/30">
                            Detenida por falla: {faultSummary}
                          </p>
                        )
                      )}

                      <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800">
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1 truncate">
                          <Cpu className="w-3.5 h-3.5 shrink-0" />
                          {stopped
                            ? 'Exenta de TPM'
                            : machineTpl
                              ? `${machineTpl.items.length} pasos TPM`
                              : asset.lastAuditAt}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {canViewMachineHistory && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate(`/maquina/${asset.id}/historial`);
                              }}
                              title="Ver Historial de Máquina"
                              className="h-8 px-2.5 rounded-md bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-[#0E2A47] dark:text-sky-300 text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                            >
                              <History className="w-3.5 h-3.5" />
                              <span>Historial</span>
                            </button>
                          )}
                          {inWarmup ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedAsset(asset);
                                window.scrollTo({ top: 0, behavior: 'smooth' });
                              }}
                              className="h-8 px-3 rounded-md bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold flex items-center gap-1 cursor-pointer transition-colors"
                            >
                              <span>Warm-Up</span>
                            </button>
                          ) : plantStopped ? (
                            <span className="h-8 px-2.5 rounded-md bg-rose-600/15 border border-rose-400/40 text-rose-700 dark:text-rose-300 text-[11px] font-bold inline-flex items-center">
                              Paro Eléctrico
                            </span>
                          ) : stopped ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate('/tickets');
                              }}
                              className="h-8 px-3 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                            >
                              <OctagonAlert className="w-3.5 h-3.5" />
                              <span>Hallazgo</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleLaunchMachineTpm(asset);
                              }}
                              className="h-8 px-3 rounded-md bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] text-white text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Hacer TPM</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </section>
    </div>
  );
};
