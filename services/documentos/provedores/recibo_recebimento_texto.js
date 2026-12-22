/*
 * Bloco "Recibo de recebimento" do editor de modelos (tipo recibo_recebimento): o texto do recibo com os títulos da baixa
 * e as formas de pagamento. O usuário parte dele para montar o recibo da empresa.
 */
module.exports = `<h2 style="text-align:center">RECIBO</h2>
<p style="text-align:right"><strong>{{recebimento.valor_pago|moeda_rs}}</strong></p>
<p style="text-align:justify">Recebemos de <strong>{{cliente.nome}}</strong><span data-se="cliente.documento" data-se-op="preenchido">, CPF/CNPJ {{cliente.documento}}</span>, a importância de <strong>{{recebimento.valor_pago|moeda_rs}}</strong> ({{recebimento.valor_pago_extenso}}), referente aos títulos abaixo:</p>
<table class="doc-tabela" style="width:100%"><thead><tr><th>Documento</th><th style="text-align:center">Parcela</th><th style="text-align:center">Vencimento</th><th style="text-align:right">Valor</th><th style="text-align:right">Juros e multa</th><th style="text-align:right">Desconto</th><th style="text-align:right">Valor pago</th></tr></thead><tbody>
<tr data-repetir="titulos"><td>{{titulo.documento}}</td><td style="text-align:center">{{titulo.parcela}}</td><td style="text-align:center">{{titulo.vencimento}}</td><td style="text-align:right">{{titulo.valor}}</td><td style="text-align:right">{{titulo.acrescimos}}</td><td style="text-align:right">{{titulo.desconto}}</td><td style="text-align:right">{{titulo.valor_pago}}</td></tr>
</tbody></table>
<p><br></p>
<p data-se="recebimento.formas" data-se-op="preenchido"><strong>Forma de pagamento:</strong> {{recebimento.formas}}</p>
<p style="text-align:right">{{recebimento.local_data}}</p>
<p><br></p>
<p><br></p>
<p style="text-align:center">________________________________________<br>{{empresa.razao_social}}<br>CNPJ {{empresa.cnpj}}</p>`;
