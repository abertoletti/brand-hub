'use client';

export function PublicComponent() {
  return (
    <section className="flex flex-col gap-[16px] p-[24px] rounded-[16px] bg-newBgColorInner">
      <h2 className="text-[24px] font-semibold">Agenti e API</h2>
      <p>Collega Codex, Claude Code o Cursor a Brand Folio. Configura gli accessi per brand e scarica la skill e la CLI per il tuo computer.</p>
      <a className="underline font-semibold" href="/hub/#agents">Apri Agenti e API →</a>
    </section>
  );
}
