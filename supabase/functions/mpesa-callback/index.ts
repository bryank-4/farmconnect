import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

interface CallbackMetadataItem {
  Name: string;
  Value?: string | number;
}

interface StkCallback {
  MerchantRequestID?: string;
  CheckoutRequestID?: string;
  ResultCode?: number;
  ResultDesc?: string;
  CallbackMetadata?: {
    Item?: CallbackMetadataItem[];
  };
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const body = await req.json();
    const stkCallback: StkCallback | undefined = body?.Body?.stkCallback;

    if (!stkCallback?.CheckoutRequestID || typeof stkCallback.ResultCode !== "number") {
      return new Response(JSON.stringify({ error: "Invalid M-Pesa callback payload" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) {
      throw new Error("Missing Supabase environment variables");
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey);
    const checkoutRequestId = stkCallback.CheckoutRequestID;

    // Verify checkout_request_id matches known pending orders/transactions
    const { data: matchingOrders, error: orderLookupError } = await supabase
      .from("orders")
      .select("id, status")
      .eq("checkout_request_id", checkoutRequestId);

    if (orderLookupError) {
      console.error("Order lookup error:", orderLookupError);
      throw orderLookupError;
    }

    if (!matchingOrders || matchingOrders.length === 0) {
      console.warn("Received callback for unknown CheckoutRequestID:", checkoutRequestId);
      return new Response(JSON.stringify({ ResultCode: 0, ResultDesc: "Accepted" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    const metadataItems = stkCallback.CallbackMetadata?.Item ?? [];
    const getMeta = (name: string) =>
      metadataItems.find((item) => item.Name === name)?.Value;

    const receiptNumber = getMeta("MpesaReceiptNumber")?.toString() ?? null;
    const paidPhone = getMeta("PhoneNumber")?.toString() ?? null;
    const nowIso = new Date().toISOString();

    if (stkCallback.ResultCode === 0) {
      const { error: updateOrdersError } = await supabase
        .from("orders")
        .update({ status: "Confirmed" })
        .eq("checkout_request_id", checkoutRequestId)
        .eq("status", "Pending");

      if (updateOrdersError) {
        console.error("Failed to confirm orders:", updateOrdersError);
        throw updateOrdersError;
      }

      const { error: updateTxError } = await supabase
        .from("transactions")
        .update({
          status: "completed",
          mpesa_receipt_number: receiptNumber,
          phone_number: paidPhone,
          raw_callback: body,
          updated_at: nowIso,
        })
        .eq("checkout_request_id", checkoutRequestId);

      if (updateTxError) {
        console.error("Failed to update transactions:", updateTxError);
      }
    } else {
      const txStatus = stkCallback.ResultCode === 1032 ? "cancelled" : "failed";
      const { error: updateTxError } = await supabase
        .from("transactions")
        .update({
          status: txStatus,
          raw_callback: body,
          updated_at: nowIso,
        })
        .eq("checkout_request_id", checkoutRequestId);

      if (updateTxError) {
        console.error("Failed to update failed transactions:", updateTxError);
      }
    }

    return new Response(JSON.stringify({ ResultCode: 0, ResultDesc: "Accepted" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("M-Pesa callback processing error:", error);
    return new Response(
      JSON.stringify({ ResultCode: 1, ResultDesc: "Internal processing error" }),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      }
    );
  }
});
