/** 途中で折り返さない、ひとかたまりの言葉。言葉の途中で行が替わらないように、文を区切って並べる */
export const Cut = ({ children }: { children: React.ReactNode }) => <span className="inline-block">{children}</span>;
