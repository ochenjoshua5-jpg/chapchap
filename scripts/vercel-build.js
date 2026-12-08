// Keep the original entrypoint available for existing local workflows while
// sharing one static-host export implementation with Netlify.
require('./static-host-build')
