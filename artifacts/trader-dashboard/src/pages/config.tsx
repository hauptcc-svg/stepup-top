import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useGetConfig, useUpdateConfig, getGetConfigQueryKey } from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { useEffect, useRef } from "react";
import { Settings, Save, AlertCircle } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

const configSchema = z.object({
  enabled: z.boolean(),
  defaultSize: z.coerce.number().int().min(1),
  maxPositionSize: z.coerce.number().int().min(1),
  tpPoints: z.union([z.coerce.number().int().min(1), z.literal("")]).optional(),
  slPoints: z.union([z.coerce.number().int().min(1), z.literal("")]).optional(),
  allowedContracts: z.string().min(1, "At least one contract required"),
  telegramEnabled: z.boolean(),
});

type ConfigValues = z.infer<typeof configSchema>;

export default function Config() {
  const { toast } = useToast();
  const { data: config, isLoading } = useGetConfig({
    query: {
      queryKey: getGetConfigQueryKey(),
    }
  });

  const updateConfig = useUpdateConfig({
    mutation: {
      onSuccess: () => {
        toast({
          title: "Configuration Saved",
          description: "Bot settings have been updated successfully.",
        });
      },
      onError: () => {
        toast({
          variant: "destructive",
          title: "Update Failed",
          description: "Failed to save configuration settings.",
        });
      }
    }
  });

  const form = useForm<ConfigValues>({
    resolver: zodResolver(configSchema),
    defaultValues: {
      enabled: false,
      defaultSize: 1,
      maxPositionSize: 1,
      tpPoints: "",
      slPoints: "",
      allowedContracts: "ES, NQ",
      telegramEnabled: false,
    },
  });

  const initialized = useRef(false);

  useEffect(() => {
    if (config && !initialized.current) {
      form.reset({
        enabled: config.enabled,
        defaultSize: config.defaultSize,
        maxPositionSize: config.maxPositionSize,
        tpPoints: config.tpPoints ?? "",
        slPoints: config.slPoints ?? "",
        allowedContracts: config.allowedContracts.join(", "),
        telegramEnabled: config.telegramEnabled,
      });
      initialized.current = true;
    }
  }, [config, form]);

  function onSubmit(data: ConfigValues) {
    const contractsArray = data.allowedContracts
      .split(",")
      .map(c => c.trim().toUpperCase())
      .filter(Boolean);

    const tpPoints = data.tpPoints === "" || data.tpPoints == null ? null : Number(data.tpPoints);
    const slPoints = data.slPoints === "" || data.slPoints == null ? null : Number(data.slPoints);

    updateConfig.mutate({
      data: {
        enabled: data.enabled,
        defaultSize: data.defaultSize,
        maxPositionSize: data.maxPositionSize,
        tpPoints,
        slPoints,
        allowedContracts: contractsArray,
        telegramEnabled: data.telegramEnabled,
      }
    });
  }

  if (isLoading) {
    return <div className="p-8 text-center font-mono text-muted-foreground">LOADING_CONFIGURATION...</div>;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl md:text-3xl font-bold tracking-tight mb-1">Configuration</h1>
        <p className="text-muted-foreground font-mono text-sm">System parameters and risk controls.</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <Card className="md:col-span-2 bg-card">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Settings className="h-5 w-5 text-primary" />
              Bot Parameters
            </CardTitle>
            <CardDescription>Configure how the bot interprets and executes webhook alerts.</CardDescription>
          </CardHeader>
          <CardContent>
            <Form {...form}>
              <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
                
                <div className="p-4 border border-border rounded-lg bg-secondary/20">
                  <FormField
                    control={form.control}
                    name="enabled"
                    render={({ field }) => (
                      <FormItem className="flex flex-row items-center justify-between">
                        <div className="space-y-0.5">
                          <FormLabel className="text-base font-bold">Master Switch</FormLabel>
                          <FormDescription>
                            Enable or disable live order execution from webhooks.
                          </FormDescription>
                        </div>
                        <FormControl>
                          <Switch
                            checked={field.value}
                            onCheckedChange={field.onChange}
                            className="data-[state=checked]:bg-success"
                          />
                        </FormControl>
                      </FormItem>
                    )}
                  />
                </div>

                <div className="grid grid-cols-1 gap-6">
                  <FormField
                    control={form.control}
                    name="defaultSize"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="font-mono text-xs font-bold uppercase">Default Position Size</FormLabel>
                        <FormDescription className="text-xs mb-2">Fallback size used if webhook payload omits size.</FormDescription>
                        <FormControl>
                          <Input type="number" min="1" {...field} className="font-mono w-32" />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="maxPositionSize"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="font-mono text-xs font-bold uppercase">Max Position Size</FormLabel>
                        <FormDescription className="text-xs mb-2">
                          Hard cap on new entries. Same-direction signals are always skipped. Orders from flat that exceed this size are blocked.
                        </FormDescription>
                        <FormControl>
                          <Input type="number" min="1" {...field} className="font-mono w-32" />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <div className="p-4 border border-border rounded-lg bg-secondary/10 space-y-4">
                    <div>
                      <p className="font-mono text-xs font-bold uppercase text-foreground">Bracket Orders (TP / SL)</p>
                      <p className="text-xs text-muted-foreground mt-1">
                        Global defaults in price points from entry. Leave blank to disable.
                        Override per-signal by sending <code className="font-mono text-xs bg-secondary px-1 rounded">tp_price</code> or <code className="font-mono text-xs bg-secondary px-1 rounded">tp_points</code> in the webhook.
                      </p>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <FormField
                        control={form.control}
                        name="tpPoints"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel className="font-mono text-xs font-bold uppercase text-green-500">TP Points</FormLabel>
                            <FormControl>
                              <Input
                                type="number"
                                min="1"
                                placeholder="e.g. 100"
                                {...field}
                                value={field.value ?? ""}
                                className="font-mono w-32"
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      <FormField
                        control={form.control}
                        name="slPoints"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel className="font-mono text-xs font-bold uppercase text-red-500">SL Points</FormLabel>
                            <FormControl>
                              <Input
                                type="number"
                                min="1"
                                placeholder="e.g. 50"
                                {...field}
                                value={field.value ?? ""}
                                className="font-mono w-32"
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </div>
                  </div>

                  <FormField
                    control={form.control}
                    name="allowedContracts"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="font-mono text-xs font-bold uppercase">Allowed Contracts</FormLabel>
                        <FormDescription className="text-xs mb-2">Comma-separated list of permitted symbols (e.g., ES, NQ, MES). Alerts for unlisted symbols will be rejected.</FormDescription>
                        <FormControl>
                          <Input placeholder="ES, NQ, MES" {...field} className="font-mono uppercase" />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="telegramEnabled"
                    render={({ field }) => (
                      <FormItem className="flex flex-row items-center justify-between p-4 border border-border rounded-lg">
                        <div className="space-y-0.5">
                          <FormLabel className="font-bold">Telegram Notifications</FormLabel>
                          <FormDescription>
                            Send execution alerts to configured Telegram channel.
                          </FormDescription>
                        </div>
                        <FormControl>
                          <Switch
                            checked={field.value}
                            onCheckedChange={field.onChange}
                          />
                        </FormControl>
                      </FormItem>
                    )}
                  />
                </div>

                <Button 
                  type="submit" 
                  disabled={updateConfig.isPending || !form.formState.isDirty}
                  className="w-full sm:w-auto"
                >
                  <Save className="mr-2 h-4 w-4" />
                  {updateConfig.isPending ? "SAVING..." : "SAVE CONFIGURATION"}
                </Button>
              </form>
            </Form>
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Alert className="bg-primary/5 border-primary/20">
            <AlertCircle className="h-4 w-4 text-primary" />
            <AlertTitle className="font-bold tracking-wide uppercase">Webhook Auth</AlertTitle>
            <AlertDescription className="text-sm mt-2 opacity-90 leading-relaxed">
              Ensure your TradingView alerts include the correct authentication headers if configured on the server.
            </AlertDescription>
          </Alert>

          <Card className="bg-card">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground uppercase tracking-wider">TP / SL Priority</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-sm space-y-3 text-muted-foreground">
                <p className="text-xs leading-relaxed">Bracket prices are resolved in this order for each signal:</p>
                <ol className="text-xs space-y-2 list-decimal list-inside">
                  <li><code className="font-mono bg-secondary px-1 rounded">tp_price</code> — exact price from strategy (highest priority)</li>
                  <li><code className="font-mono bg-secondary px-1 rounded">tp_points</code> — per-signal points override</li>
                  <li>TP Points above — global dashboard default</li>
                </ol>
                <p className="text-xs text-muted-foreground/70 pt-1">The bot cancels the remaining bracket order automatically when the position closes.</p>
              </div>
            </CardContent>
          </Card>

          <Card className="bg-card">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground uppercase tracking-wider">Security</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-sm space-y-4">
                <p className="text-muted-foreground">The bot validates incoming requests against the Allowed Contracts list to prevent unauthorized trading of wrong instruments.</p>
                <div className="p-3 bg-secondary/50 rounded-md border border-border font-mono text-xs">
                  <span className="text-muted-foreground block mb-1">Server Origin:</span>
                  <span className="text-primary break-all">{window.location.origin}</span>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
