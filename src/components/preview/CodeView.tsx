interface CodeViewProps {
  markdown: string;
}

export function CodeView({ markdown }: CodeViewProps) {
  const lines = markdown.split('\n');

  return (
    <pre className="font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-gray-800 dark:text-gray-200 bg-gray-50 dark:bg-black/30 p-4 rounded-xl border border-gray-200 dark:border-surface-border select-text">
      {lines.map((line, i) => {
        const isHeading = /^#{1,6}\s/.test(line);
        const isMath = /^\$\$/.test(line.trim()) || /\$\$.+\$\$/.test(line);
        return (
          <span
            key={i}
            className={
              isHeading ? 'code-md-h' : isMath ? 'code-md-math' : undefined
            }
          >
            {line}
            {i < lines.length - 1 ? '\n' : ''}
          </span>
        );
      })}
    </pre>
  );
}
