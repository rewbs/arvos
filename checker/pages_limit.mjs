/** What Cloudflare Pages takes for one file. It serves the instruments of the editor. */
export const PAGES_FILE_BYTES=25*1024*1024;
export const tooLargeText=(name,size)=>`${name} has ${size} bytes, and Cloudflare Pages serves files of at most ${PAGES_FILE_BYTES} (25 MiB). Make it smaller`;
