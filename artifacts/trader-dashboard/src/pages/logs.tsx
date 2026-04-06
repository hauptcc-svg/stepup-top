import { useGetLogs, getGetLogsQueryKey } from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { format } from "date-fns";
import { Activity, AlertCircle, CheckCircle2, XCircle, Settings, ShieldAlert, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";

const ActivityLogEventType = {
  webhook_received: "webhook_received",
  order_placed: "order_placed",
  order_failed: "order_failed",
  auth_success: "auth_success",
  auth_failure: "auth_failure",
  config_changed: "config_changed",
} as const;

export default function Logs() {
  const { data: logs, isLoading } = useGetLogs({
    query: {
      queryKey: getGetLogsQueryKey(),
      refetchInterval: 10000, // auto refresh
    }
  });

  const getLogIcon = (type: string) => {
    switch(type) {
      case ActivityLogEventType.webhook_received: return <Activity className="h-4 w-4 text-primary" />;
      case ActivityLogEventType.order_placed: return <CheckCircle2 className="h-4 w-4 text-success" />;
      case ActivityLogEventType.order_failed: return <XCircle className="h-4 w-4 text-destructive" />;
      case ActivityLogEventType.config_changed: return <Settings className="h-4 w-4 text-warning" />;
      case ActivityLogEventType.auth_success: return <ShieldCheck className="h-4 w-4 text-success" />;
      case ActivityLogEventType.auth_failure: return <ShieldAlert className="h-4 w-4 text-destructive" />;
      default: return <AlertCircle className="h-4 w-4 text-muted-foreground" />;
    }
  };

  const getLogColor = (type: string) => {
    switch(type) {
      case ActivityLogEventType.webhook_received: return "border-primary/20 bg-primary/5 text-primary";
      case ActivityLogEventType.order_placed: return "border-success/20 bg-success/5 text-success";
      case ActivityLogEventType.order_failed: return "border-destructive/20 bg-destructive/5 text-destructive";
      case ActivityLogEventType.config_changed: return "border-warning/20 bg-warning/5 text-warning";
      case ActivityLogEventType.auth_success: return "border-success/20 bg-success/5 text-success";
      case ActivityLogEventType.auth_failure: return "border-destructive/20 bg-destructive/5 text-destructive";
      default: return "border-border bg-secondary/20 text-foreground";
    }
  };

  return (
    <div className="space-y-6 h-full flex flex-col">
      <div>
        <h1 className="text-2xl md:text-3xl font-bold tracking-tight mb-1">Activity Logs</h1>
        <p className="text-muted-foreground font-mono text-sm">Real-time system event stream.</p>
      </div>

      <Card className="bg-card flex-1 flex flex-col min-h-[500px]">
        <CardHeader className="border-b border-border pb-4">
          <CardTitle className="text-sm font-mono uppercase tracking-widest text-muted-foreground flex justify-between items-center">
            <span>System Output</span>
            {isLoading && <span className="text-primary animate-pulse text-xs">STREAMING...</span>}
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0 flex-1 overflow-auto bg-background/50">
          <div className="font-mono text-sm p-4 space-y-2">
            {!logs || logs.length === 0 ? (
              <div className="text-muted-foreground text-center py-10 opacity-50">
                SYSTEM_IDLE: AWAITING_EVENTS
              </div>
            ) : (
              logs.map((log) => (
                <div key={log.id} className={`flex gap-3 items-start p-2.5 rounded border ${getLogColor(log.eventType)} transition-colors`}>
                  <div className="mt-0.5 shrink-0">
                    {getLogIcon(log.eventType)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-4 mb-1">
                      <span className="font-bold tracking-tight opacity-90">{log.message}</span>
                      <span className="text-xs opacity-50 shrink-0 whitespace-nowrap">
                        {format(new Date(log.createdAt), "MM-dd HH:mm:ss")}
                      </span>
                    </div>
                    {log.details && (
                      <div className="text-xs opacity-70 bg-background/50 p-2 rounded mt-2 overflow-x-auto whitespace-pre-wrap break-all border border-border/50">
                        {log.details}
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
