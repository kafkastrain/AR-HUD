import { ChangeEvent, FormEvent, RefObject, useRef, useState } from 'react';
import { Camera, Plus, ShieldCheck, Trash2, Upload, Users, X } from 'lucide-react';
import {
  capturePortraitFromVideo,
  compressImageFileToDataUrl,
  FamilyMember,
} from '../family/familyStore';

interface FamilyCircleModalProps {
  open: boolean;
  onClose: () => void;
  members: FamilyMember[];
  onAddMember: (member: FamilyMember) => void;
  onRemoveMember: (id: string) => void;
  videoRef: RefObject<HTMLVideoElement | null>;
  audioOnlyMode: boolean;
}

export function FamilyCircleModal({
  open,
  onClose,
  members,
  onAddMember,
  onRemoveMember,
  videoRef,
  audioOnlyMode,
}: FamilyCircleModalProps) {
  const [name, setName] = useState('');
  const [relation, setRelation] = useState('');
  const [previewPhoto, setPreviewPhoto] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setError(null);
    setIsProcessing(true);
    try {
      const dataUrl = await compressImageFileToDataUrl(file);
      setPreviewPhoto(dataUrl);
    } catch {
      setError('Could not read that image. Try a JPG or PNG photo.');
    } finally {
      setIsProcessing(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleSnapLive = () => {
    setError(null);
    const video = videoRef.current;
    if (!video || audioOnlyMode) {
      setError('Camera feed is unavailable right now.');
      return;
    }
    const dataUrl = capturePortraitFromVideo(video);
    if (!dataUrl) {
      setError('Wait for camera video to start before snapping.');
      return;
    }
    setPreviewPhoto(dataUrl);
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Enter a name first.');
      return;
    }
    if (!previewPhoto) {
      setError('Upload a photo or snap from the camera.');
      return;
    }

    onAddMember({
      id: `fam_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: trimmedName,
      relation: relation.trim(),
      photoDataUrl: previewPhoto,
      createdAt: Date.now(),
    });

    setName('');
    setRelation('');
    setPreviewPhoto(null);
    setError(null);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label="Close Family Circle"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="animate-hud-menu-up flex max-h-[86vh] w-full max-w-[440px] flex-col overflow-hidden rounded-[24px] border border-cyan-300/24 bg-[#070b14]/96 shadow-[0_24px_72px_rgba(0,0,0,0.88)] backdrop-blur-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3.5">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-cyan-300" />
            <h2 className="font-waveguide text-[15px] font-bold text-white">
              Close Family Circle
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Family Circle"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/8 text-white/75 transition-colors hover:bg-white/16 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
          {/* Explicit On-Device Privacy Note */}
          <div className="flex items-center gap-2 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-300" />
            <span className="font-hud-mono text-[10.5px] font-semibold tracking-[0.04em] text-emerald-200">
              On-Device Family Circle Only • Zero Cloud Face Indexing
            </span>
          </div>

          <p className="text-[12.5px] leading-relaxed text-white/65">
            Enroll close family or caregivers locally. Recognized faces appear in your Right-Eye
            Waveguide identity anchor; strangers always show as <span className="font-semibold text-white/85">UNKNOWN PERSON</span>.
          </p>

          {/* Add Person Form */}
          <form onSubmit={handleSubmit} className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
            <div className="flex items-center gap-3">
              {/* Portrait Preview */}
              <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full border border-cyan-300/28 bg-white/5">
                {previewPhoto ? (
                  <img
                    src={previewPhoto}
                    alt="Portrait preview"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <Users className="h-6 w-6 text-white/30" />
                )}
              </div>

              {/* Photo Source Actions */}
              <div className="flex flex-1 flex-wrap gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => void handleFileChange(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isProcessing}
                  className="flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/14 bg-white/8 px-3 text-[12px] font-semibold text-white transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                >
                  <Upload className="h-3.5 w-3.5 text-cyan-300" />
                  <span>{isProcessing ? 'Loading...' : 'Upload Photo'}</span>
                </button>
                {!audioOnlyMode && (
                  <button
                    type="button"
                    onClick={handleSnapLive}
                    className="flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/14 bg-white/8 px-3 text-[12px] font-semibold text-white transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                  >
                    <Camera className="h-3.5 w-3.5 text-cyan-300" />
                    <span>Snap Live</span>
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Name (e.g. Ramesh)"
                maxLength={32}
                className="min-h-[40px] w-full rounded-xl border border-white/14 bg-black/40 px-3 text-[13px] text-white placeholder:text-white/38 focus:border-cyan-400/60 focus:outline-none"
              />
              <input
                type="text"
                value={relation}
                onChange={(e) => setRelation(e.target.value)}
                placeholder="Relation (e.g. Son)"
                maxLength={24}
                className="min-h-[40px] w-full rounded-xl border border-white/14 bg-black/40 px-3 text-[13px] text-white placeholder:text-white/38 focus:border-cyan-400/60 focus:outline-none"
              />
            </div>

            {error && <p className="text-[12px] font-medium text-rose-400">{error}</p>}

            <button
              type="submit"
              className="font-hud-display flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl bg-cyan-400/90 px-4 text-[13px] font-semibold text-zinc-950 transition-colors hover:bg-cyan-300 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <Plus className="h-4 w-4" />
              <span>Add to Family Circle</span>
            </button>
          </form>

          {/* Enrolled Family Members List */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[12px] text-white/50">
              <span>Enrolled people</span>
              <span className="tabular-nums">{members.length} saved</span>
            </div>

            {members.length === 0 ? (
              <p className="rounded-xl border border-dashed border-white/12 px-3.5 py-4 text-center text-[12.5px] text-white/45">
                No family photos added yet. Upload a clear face photo above to enable name tags.
              </p>
            ) : (
              <ul className="space-y-2">
                {members.map((member) => (
                  <li
                    key={member.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <img
                        src={member.photoDataUrl}
                        alt={member.name}
                        className="h-10 w-10 shrink-0 rounded-full border border-cyan-300/25 object-cover"
                      />
                      <div className="min-w-0">
                        <p className="font-hud-display truncate text-[13.5px] font-semibold text-white">
                          {member.name}
                        </p>
                        {member.relation && (
                          <p className="truncate text-[11.5px] text-cyan-200/70">
                            {member.relation}
                          </p>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onRemoveMember(member.id)}
                      aria-label={`Remove ${member.name}`}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white/45 transition-colors hover:bg-rose-500/20 hover:text-rose-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
