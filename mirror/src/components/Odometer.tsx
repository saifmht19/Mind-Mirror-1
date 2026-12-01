/** Score that rolls like a mechanical counter. Screen readers get the plain value. */
export function Odometer({value, className = ''}: {value: string; className?: string}) {
  return (
    <span className={`mono inline-flex overflow-hidden ${className}`} role="img" aria-label={value} style={{height: '1em', lineHeight: 1}}>
      {[...value].map((ch, i) =>
        /\d/.test(ch) ? (
          <span key={i} aria-hidden="true" className="inline-block" style={{height: '1em'}}>
            <span className="flex flex-col" style={{transform: `translateY(-${Number(ch)}em)`, transition: 'transform 900ms cubic-bezier(.16,1,.3,1)'}}>
              {'0123456789'.split('').map(d => <span key={d} style={{height: '1em'}}>{d}</span>)}
            </span>
          </span>
        ) : <span key={i} aria-hidden="true">{ch}</span>,
      )}
    </span>
  )
}
