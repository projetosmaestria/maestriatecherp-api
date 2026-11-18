/*
 * Conferência do SAX Separação (Windows) pela API: o aplicativo deixa de acessar o MySQL.
 * Plano: sax-separacao/docs/planejamento_api.md (contrato na seção 3.1); decisões: saxweb-ia/decisoes/vendas/separacao_conferencia.md.
 */
const contexto = require('./contexto');
const pedidos = require('./pedidos');
const abertura = require('./abertura');
const sessao = require('./sessao');
const gravacao = require('./gravacao');
const autorizacao = require('./autorizacao');
const diferencas = require('./diferencas');
const { ErroConferencia } = require('./comum');

module.exports = {
	ErroConferencia,
	contexto: contexto.contexto,
	empresas: contexto.empresas,
	setores: contexto.setores,
	pedidos: pedidos.pedidos,
	carrinhos: pedidos.carrinhos,
	carrinhoPeloCodigo: pedidos.carrinhoPeloCodigo,
	liberarCarrinho: pedidos.liberarCarrinho,
	abrir: abertura.abrir,
	sinal: sessao.sinal,
	ocorrencias: sessao.ocorrencias,
	codigo: sessao.codigo,
	trocarSetor: sessao.trocarSetor,
	cancelar: sessao.cancelar,
	liberarTrava: sessao.liberarTrava,
	estoque: gravacao.estoque,
	volumes: gravacao.volumes,
	gravar: gravacao.gravar,
	autorizar: autorizacao.emitir,
	diferencas: diferencas.listar,
};
