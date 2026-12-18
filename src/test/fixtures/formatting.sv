`define WIDTH 8
module example(input logic clk,output logic [`WIDTH-1:0] data);
always_ff @(posedge clk) begin
data<=data+1;
end
// verilog_format: off
wire  deliberately_unformatted ;
// verilog_format: on
endmodule
