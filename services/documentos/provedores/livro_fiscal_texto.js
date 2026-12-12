/*
 * Texto padrão do termo de abertura/encerramento do livro fiscal (modelos de documentos, tipo termo_livro_fiscal): o
 * bloco pronto do editor e o texto usado quando a empresa não tem modelo nem texto do SAX desktop. Em arquivo próprio
 * porque o catálogo (catalogo.js) o usa e não pode depender do provedor (que usa o motor, que usa o catálogo).
 * Abertura "servirá", encerramento "serviu" (condição em termo.abertura).
 */
module.exports = `<h2 style="text-align:center">TERMO DE {{termo.tipo_maiusculo}}</h2>
<p style="text-align:center"><strong>LIVRO REGISTRO DE {{termo.livro_maiusculo}}</strong><span data-se="termo.modelo" data-se-op="preenchido"> · MODELO {{termo.modelo}}</span> · Nº {{termo.numero}}</p>
<p>&nbsp;</p>
<p style="text-align:justify" data-se="termo.abertura" data-se-op="igual" data-se-valor="S">Contém este livro {{termo.folhas}} ({{termo.folhas_extenso}}) folhas, numeradas eletronicamente de 1 a {{termo.folhas}}, e servirá para o lançamento das operações próprias do estabelecimento do contribuinte abaixo identificado:</p>
<p style="text-align:justify" data-se="termo.abertura" data-se-op="igual" data-se-valor="N">Contém este livro {{termo.folhas}} ({{termo.folhas_extenso}}) folhas, numeradas eletronicamente de 1 a {{termo.folhas}}, e serviu para o lançamento das operações próprias do estabelecimento do contribuinte abaixo identificado:</p>
<p>&nbsp;</p>
<table class="doc-tabela" style="width:100%"><tbody>
<tr><td style="width:30%"><strong>Nome empresarial</strong></td><td>{{empresa.razao_social}}</td></tr>
<tr><td><strong>Endereço</strong></td><td>{{empresa.endereco}} - {{empresa.bairro}}</td></tr>
<tr><td><strong>Município/UF</strong></td><td>{{empresa.cidade_uf}} · CEP {{empresa.cep}}</td></tr>
<tr><td><strong>Inscrição estadual</strong></td><td>{{empresa.inscricao_estadual}}</td></tr>
<tr><td><strong>CNPJ</strong></td><td>{{empresa.cnpj}}</td></tr>
</tbody></table>
<p>&nbsp;</p>
<p style="text-align:right">{{termo.local_data}}</p>
<p>&nbsp;</p><p>&nbsp;</p>
<table class="doc-sem-borda" style="width:100%"><tbody><tr>
<td style="width:45%;text-align:center;border-top:0.5pt solid #333">{{empresa.razao_social}}<br>Contribuinte</td>
<td style="width:10%"></td>
<td style="width:45%;text-align:center;border-top:0.5pt solid #333">Contabilista responsável<br>CRC</td>
</tr></tbody></table>`;
