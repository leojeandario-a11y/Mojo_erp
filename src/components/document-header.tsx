import Image from "next/image";

export function DocumentHeader() {
  return (
    <div className="document-header">
      <Image
        src="/MoJo%20Header.png"
        alt="MoJo PIKtures"
        width={2400}
        height={3000}
        sizes="100vw"
        loading="eager"
        unoptimized
      />
    </div>
  );
}
