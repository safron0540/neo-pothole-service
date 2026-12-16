import { useEffect, useRef } from 'react';
import { CloseIcon } from './UiIcons';

type Props = { src: string; alt: string; onClose: () => void };

export function PhotoPreview({ src, alt, onClose }: Props) {
  const preview = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    preview.current?.showModal();
  }, []);

  return (
    <dialog ref={preview} aria-label="Просмотр фотографии" onClose={onClose}
      className="fixed inset-0 m-auto max-h-[96dvh] max-w-[98vw] overflow-visible bg-transparent p-0 backdrop:bg-black/80"
      onClick={event => { if (event.target === event.currentTarget) preview.current?.close(); }}>
      <button type="button" aria-label="Закрыть фото" onClick={() => preview.current?.close()}
        className="absolute top-0 right-0 sm:-right-12 grid size-10 cursor-pointer place-items-center rounded-full bg-white text-neutral-800 shadow hover:bg-neutral-200">
        <CloseIcon className="size-5" />
      </button>
      <img src={src} alt={alt} className="max-h-[90dvh] max-w-[94vw] rounded-lg object-contain sm:max-w-[82vw]" />
    </dialog>
  );
}
