/*
 * Blocos prontos do editor de modelos para a ordem de produção (tipo ordem_producao). "completa" junta todos e é o
 * ponto de partida do modelo da empresa.
 */
const dados = `<table class="doc-tabela" style="width:100%"><tbody>
<tr><td colspan="2"><strong>Produto:</strong> {{produto.codigo}} - {{produto.descricao}}</td><td><strong>Quantidade:</strong> {{ordem.quantidade}} {{produto.unidade}}</td></tr>
<tr><td><strong>Referência:</strong> {{produto.referencia}}</td><td><strong>Cód. da produção:</strong> {{ordem.codigo_producao}}</td><td><strong>Lote:</strong> {{ordem.lote}}</td></tr>
<tr><td><strong>Início:</strong> {{ordem.inicio}}</td><td><strong>Previsão:</strong> {{ordem.previsao}}</td><td><strong>Situação:</strong> {{ordem.situacao}}</td></tr>
<tr><td><strong>Setor de destino:</strong> {{ordem.setor}}</td><td><strong>Responsável:</strong> {{ordem.responsavel}}</td><td><strong>Urgente:</strong> {{ordem.urgente}}</td></tr>
<tr data-se="ordem.observacoes" data-se-op="preenchido"><td colspan="3"><strong>Observações:</strong> {{ordem.observacoes}}</td></tr>
</tbody></table><p></p>`;

const caracteristicas = `<table class="doc-tabela" data-se="ordem.quantidade_caracteristicas" data-se-op="maior" data-se-valor="0" style="width:60%"><thead><tr><th>Característica</th><th style="width:40%">Valor</th></tr></thead><tbody>
<tr data-repetir="caracteristicas_op"><td>{{caracteristica.descricao}}</td><td>{{caracteristica.valor_unidade}}</td></tr>
</tbody></table><p></p>`;

const componentes = `<table class="doc-tabela" data-se="ordem.quantidade_componentes" data-se-op="maior" data-se-valor="0" style="width:100%"><thead><tr>
<th style="width:7%;text-align:center">Item</th><th style="width:11%">Código</th><th>Componente</th><th style="width:16%">Setor</th><th style="width:7%;text-align:center">Un.</th><th style="width:13%;text-align:right">Quantidade</th><th style="width:13%;text-align:right">Utilizado</th>
</tr></thead><tbody>
<tr data-repetir="componentes_op"><td style="text-align:center">{{material.item}}</td><td>{{material.codigo}}</td><td>{{material.descricao}}</td><td>{{material.setor}}</td><td style="text-align:center">{{material.unidade}}</td><td style="text-align:right">{{material.quantidade}}</td><td style="text-align:right">{{material.utilizado}}</td></tr>
</tbody></table><p></p>`;

const operacoes = `<table class="doc-tabela" data-se="ordem.quantidade_operacoes" data-se-op="maior" data-se-valor="0" style="width:100%"><thead><tr>
<th style="width:7%;text-align:center">Seq.</th><th>Operação</th><th style="width:22%">Recurso / célula</th><th style="width:11%;text-align:center">Tempo previsto</th><th style="width:32%;text-align:center">Código de barras</th>
</tr></thead><tbody>
<tr data-repetir="operacoes_op"><td style="text-align:center">{{operacao.sequencia}}</td><td>{{operacao.descricao}}</td><td>{{operacao.recurso}}<br>{{operacao.celula}}</td><td style="text-align:center">{{operacao.tempo_previsto}}</td><td style="text-align:center"><img src="{{operacao.barras}}" alt="Código de barras" style="height:34px"><br>{{operacao.codigo_barras}}</td></tr>
</tbody></table><p></p>`;

const apontamentos = `<table class="doc-tabela" data-se="ordem.quantidade_apontamentos" data-se-op="maior" data-se-valor="0" style="width:100%"><thead><tr>
<th>Operação</th><th style="width:20%">Início</th><th style="width:20%">Término</th><th style="width:12%;text-align:right">Produzido</th><th style="width:12%;text-align:right">Perdido</th>
</tr></thead><tbody>
<tr data-repetir="apontamentos_op"><td>{{apontamento.operacao}}</td><td>{{apontamento.data_inicio}} {{apontamento.hora_inicio}}</td><td>{{apontamento.data_termino}} {{apontamento.hora_termino}}</td><td style="text-align:right">{{apontamento.produzido}}</td><td style="text-align:right">{{apontamento.perdido}}</td></tr>
</tbody></table><p></p>`;

const pedidos = `<table class="doc-tabela" data-se="ordem.quantidade_pedidos" data-se-op="maior" data-se-valor="0" style="width:100%"><thead><tr>
<th style="width:14%">Pedido</th><th>Cliente</th><th style="width:15%;text-align:center">Data</th><th style="width:18%;text-align:center">Entrega prevista</th>
</tr></thead><tbody>
<tr data-repetir="pedidos_op"><td>{{pedido.numero}}</td><td>{{pedido.cliente}}</td><td style="text-align:center">{{pedido.data}}</td><td style="text-align:center">{{pedido.previsao_entrega}}</td></tr>
</tbody></table><p></p>`;

const imagens = `<div data-repetir="imagens_op"><p><strong>{{imagem.descricao}}</strong></p><p style="text-align:center"><img src="{{imagem.arquivo}}" alt="Imagem da ordem" style="width:320px"></p></div>`;

const assinaturas = `<p></p><table class="doc-sem-borda" style="width:100%"><tbody><tr>
<td style="width:50%;text-align:center;padding-top:30px">______________________________________<br>Produção</td>
<td style="width:50%;text-align:center;padding-top:30px">______________________________________<br>Conferência</td>
</tr></tbody></table>`;

const titulo = '<h2 style="text-align:center">ORDEM DE PRODUÇÃO Nº {{ordem.codigo}}</h2>';
const secao = (nome, contagem) => `<p data-se="ordem.${contagem}" data-se-op="maior" data-se-valor="0"><strong>${nome}</strong></p>`;

const completa = [
	titulo, dados,
	caracteristicas,
	secao('Componentes', 'quantidade_componentes'), componentes,
	secao('Operações', 'quantidade_operacoes'), operacoes,
	secao('Pedidos de origem', 'quantidade_pedidos'), pedidos,
	imagens, assinaturas,
].join('\n');

module.exports = { dados, caracteristicas, componentes, operacoes, apontamentos, pedidos, imagens, assinaturas, completa };
