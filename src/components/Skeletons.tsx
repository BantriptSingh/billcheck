export function WorkspaceSkeleton() {
  return (
    <div className="min-h-screen bg-background text-on-background flex flex-col">
      <div className="w-full max-w-4xl mx-auto px-md md:px-2xl pt-lg pb-2xl flex flex-col gap-lg" aria-busy="true" aria-label="Loading BillCheck">
        <div className="flex items-center justify-between gap-md">
          <div className="h-8 w-36 rounded-md bg-surface-container" />
          <div className="h-11 w-11 rounded-full bg-surface-container" />
        </div>
        <div className="h-10 w-64 rounded-md bg-surface-container" />
        <div className="flex flex-col divide-y divide-outline-subtle border-y border-outline">
          {[1, 2, 3].map((row) => (
            <div key={row} className="py-md flex items-center justify-between gap-md">
              <div className="flex flex-col gap-xs flex-1">
                <div className="h-5 w-48 rounded bg-surface-container" />
                <div className="h-4 w-36 rounded bg-surface-container" />
              </div>
              <div className="h-6 w-24 rounded bg-surface-container shrink-0" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function TabSkeleton() {
  return (
    <main className="flex-1 px-md md:px-2xl pt-md pb-2xl max-w-4xl w-full flex flex-col gap-lg" aria-busy="true" aria-label="Loading screen">
      <div className="h-9 w-48 rounded-md bg-surface-container" />
      <div className="h-24 w-full rounded-lg bg-surface border border-outline-subtle" />
      <div className="flex flex-col divide-y divide-outline-subtle border-y border-outline-subtle">
        {[1, 2, 3].map((i) => (
          <div key={i} className="py-md flex items-center justify-between gap-md">
            <div className="h-5 w-44 rounded bg-surface-container" />
            <div className="h-5 w-20 rounded bg-surface-container" />
          </div>
        ))}
      </div>
    </main>
  );
}
