import { z } from 'zod'

// Zod tries whether it may build code at runtime. The security policy of the shop forbids that, and browsers report every try.
z.config({ jitless: true })
