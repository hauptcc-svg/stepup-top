import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { usePlaceTestOrder } from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from "@/components/ui/card";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TerminalSquare, Send, AlertTriangle } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useState } from "react";

const TestOrderRequestSide = { buy: "buy", sell: "sell" } as const;
const TestOrderRequestOrderType = { market: "market", limit: "limit" } as const;

const formSchema = z.object({
  contract: z.string().min(1, "Contract is required").toUpperCase(),
  side: z.enum(["buy", "sell"]),
  size: z.coerce.number().int().min(1, "Size must be at least 1"),
  order_type: z.enum(["market", "limit"]).default("market"),
  price: z.coerce.number().optional().or(z.literal("")),
});

type FormValues = z.infer<typeof formSchema>;

export default function TestOrder() {
  const { toast } = useToast();
  const [result, setResult] = useState<{success: boolean, msg: string} | null>(null);
  
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      contract: "MNQ",
      side: "buy",
      size: 1,
      order_type: "market",
      price: undefined,
    },
  });

  const orderType = form.watch("order_type");

  const placeOrder = usePlaceTestOrder({
    mutation: {
      onSuccess: (data) => {
        setResult({
          success: data.success,
          msg: data.message || "Order processed"
        });
        if (data.success) {
          toast({
            title: "Order Placed",
            description: `Successfully sent test order for ${form.getValues().contract}`,
          });
        }
      },
      onError: (error) => {
        const msg =
          (error as { message?: string })?.message ||
          (error as { error?: string })?.error ||
          String(error) ||
          "Unknown error occurred";
        setResult({ success: false, msg });
        toast({
          variant: "destructive",
          title: "Order Failed",
          description: msg,
        });
      }
    }
  });

  function onSubmit(data: FormValues) {
    setResult(null);
    placeOrder.mutate({
      data: {
        contract: data.contract,
        side: data.side as TestOrderRequestSide,
        size: data.size,
        order_type: data.order_type as TestOrderRequestOrderType,
        price: data.price ? Number(data.price) : undefined,
      }
    });
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl md:text-3xl font-bold tracking-tight mb-1">Manual Execution</h1>
        <p className="text-muted-foreground font-mono text-sm">Test API connectivity by submitting manual orders.</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card className="bg-card border-primary/20">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TerminalSquare className="h-5 w-5 text-primary" />
              Order Terminal
            </CardTitle>
            <CardDescription>Submit a test order directly to the broker API</CardDescription>
          </CardHeader>
          <CardContent>
            <Form {...form}>
              <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">
                <div className="grid grid-cols-2 gap-4">
                  <FormField
                    control={form.control}
                    name="contract"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="font-mono text-xs">CONTRACT</FormLabel>
                        <Select onValueChange={field.onChange} defaultValue={field.value}>
                          <FormControl>
                            <SelectTrigger className="font-bold">
                              <SelectValue placeholder="Select contract" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="MNQ">MNQ (Micro Nasdaq)</SelectItem>
                            <SelectItem value="MES">MES (Micro S&P)</SelectItem>
                            <SelectItem value="MYM">MYM (Micro Dow)</SelectItem>
                            <SelectItem value="MGC">MGC (Micro Gold)</SelectItem>
                            <SelectItem value="MCL">MCL (Micro Crude Oil)</SelectItem>
                            <SelectItem value="MHG">MHG (Micro Copper)</SelectItem>
                            <SelectItem value="M2K">M2K (Micro Russell)</SelectItem>
                            <SelectItem value="NQ">NQ (Nasdaq)</SelectItem>
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  
                  <FormField
                    control={form.control}
                    name="size"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="font-mono text-xs">SIZE</FormLabel>
                        <FormControl>
                          <Input type="number" min="1" {...field} className="font-mono" />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <FormField
                    control={form.control}
                    name="side"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="font-mono text-xs">SIDE</FormLabel>
                        <Select onValueChange={field.onChange} defaultValue={field.value}>
                          <FormControl>
                            <SelectTrigger className={`font-bold ${field.value === 'buy' ? 'text-success' : 'text-destructive'}`}>
                              <SelectValue placeholder="Select side" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="buy" className="text-success font-bold focus:text-success">BUY</SelectItem>
                            <SelectItem value="sell" className="text-destructive font-bold focus:text-destructive">SELL</SelectItem>
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="order_type"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="font-mono text-xs">TYPE</FormLabel>
                        <Select onValueChange={field.onChange} defaultValue={field.value}>
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder="Select type" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="market">MARKET</SelectItem>
                            <SelectItem value="limit">LIMIT</SelectItem>
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                {orderType === "limit" && (
                  <FormField
                    control={form.control}
                    name="price"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="font-mono text-xs">LIMIT PRICE</FormLabel>
                        <FormControl>
                          <Input type="number" step="0.25" placeholder="0.00" {...field} value={field.value ?? ""} className="font-mono" />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                )}

                <Button 
                  type="submit" 
                  className={`w-full mt-4 font-bold tracking-widest ${
                    form.watch("side") === "buy" 
                      ? "bg-success text-success-foreground hover:bg-success/90" 
                      : "bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  }`}
                  disabled={placeOrder.isPending}
                >
                  {placeOrder.isPending ? "TRANSMITTING..." : `TRANSMIT ${form.watch("side").toUpperCase()} ORDER`}
                  {!placeOrder.isPending && <Send className="ml-2 h-4 w-4" />}
                </Button>
              </form>
            </Form>
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Alert className="bg-warning/10 text-warning border-warning/20">
            <AlertTriangle className="h-4 w-4 !text-warning" />
            <AlertTitle className="font-bold tracking-wide uppercase">Warning: Live Execution</AlertTitle>
            <AlertDescription className="text-sm mt-2 opacity-90 leading-relaxed">
              Orders placed here are transmitted directly to the configured broker account. This will result in actual positions being opened or closed depending on your account state.
            </AlertDescription>
          </Alert>

          {result && (
            <Card className={`border ${result.success ? 'border-success/50 bg-success/5' : 'border-destructive/50 bg-destructive/5'}`}>
              <CardHeader className="pb-2">
                <CardTitle className={`text-sm font-mono uppercase tracking-wider ${result.success ? 'text-success' : 'text-destructive'}`}>
                  Transmission Result
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="font-mono text-sm p-3 rounded bg-background border border-border">
                  {result.msg}
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
