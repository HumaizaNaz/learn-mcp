// Initialize Zod before the MCP SDK constructs its recursive schemas at module load.
import { z } from "zod";
void z.lazy(() => z.string());
