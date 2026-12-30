export interface BoardInfo {
  id: string;
  port: string;
  board_name: string;
  fqbn: string;
  core: string;
  chip: string;
  family: "arduino" | "esp32" | string;
  vid: string;
  pid: string;
  default_baud: number;
  is_demo: boolean;
  status: string;
  pinout_summary: string;
}

export interface PinoutEntry {
  pin: string;
  function: string;
}

export interface CompilerError {
  file: string;
  line: number;
  column: number;
  severity: string;
  message: string;
}

export interface CrashInfo {
  has_crash: boolean;
  crash_category: string;
  core: number | null;
  exception_type: string | null;
  pc: string | null;
  excvaddr: string | null;
  meaning: string | null;
  likely_cause: string | null;
  backtrace_frames: Array<{ frame: string; pc: string; sp: string }>;
  reset_cause: { code: string; explanation: string } | null;
  compiler_errors: CompilerError[];
  suspected_lines: Array<{ line: number; code: string; reason: string }>;
}

export interface SerialLine {
  id: number;
  ts: string;
  type: "status" | "data" | "crash" | "error" | "tx_echo";
  line: string;
}
