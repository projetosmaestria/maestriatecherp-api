const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const b = require('../../services/financeiro/baixa/banco');
const { criarTela } = require('./rota_tela');
const servico = require('../../services/vendas/pre_lista_postagem');

/*
 * Venda e Faturamento > Integração Correios > Pré-Lista de Postagem de Objetos (TFrmConsultaPLP do desktop): só a
 * parte HTTP. As regras ficam em services/vendas/pre_lista_postagem.
 *
 *   GET    /pre_lista_postagem/opcoes          situações e o período inicial
 *   GET    /pre_lista_postagem                 lista (texto, de, ate, fechamento_de/ate, retorno_de/ate, emissao_de/ate, id_fechamento, situacoes, ordem, offset, limit)
 *   GET    /pre_lista_postagem/disponiveis     etiquetas sem pré-lista (das empresas liberadas)
 *   POST   /pre_lista_postagem/integracao      retira etiquetas disponíveis da integração ({ etiquetas })
 *   GET    /pre_lista_postagem/:id             a pré-lista com as etiquetas
 *   GET    /pre_lista_postagem/:id/xml         XML do PLP devolvido pelos Correios
 *   POST   /pre_lista_postagem                 nova ({ etiquetas })
 *   PUT    /pre_lista_postagem/:id             altera as etiquetas da aberta ({ etiquetas })
 *   DELETE /pre_lista_postagem/:id             exclui a aberta
 * Permissão: 433.20 (o desktop não conferia nenhuma).
 */

const { PERMISSOES, NOMES_PERMISSOES, SITUACOES, DIAS_PERIODO } = servico.tabelas;
const tela = criarTela({
	nome: 'Pré-Lista de Postagem',
	caminho: 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; 433 - Integrações MaestriaTech',
	permissoes: { acessar: PERMISSOES.acessar },
	nomes: NOMES_PERMISSOES,
	usuarioDaTela: async (codigo, pode) => ({ codigo: Number(codigo) || 0, pode }),
	acessar: 'acessar as pré-listas de postagem',
});

const contexto = async (req) => ({ filiais: await filiais.condicao(req, 'nf.FILIAL') });
const ROTULOS = { etiquetas: 'Etiquetas' };
const codigos = (lista) => lista.map((e) => e.codigo).join(', ');

/** Códigos de rastreio das etiquetas (para o histórico). */
async function nomesEtiquetas(ids) {
	if (!ids.length) return '';
	return codigos(await servico.consulta.lerEtiquetas('cr.CODIGO IN (:ids)', { ids }));
}

module.exports.opcoes = tela.rota('carregar as opções', {}, async (req, res) => {
	res.json({ situacoes: SITUACOES, periodo: { de: servico.regras.diasAtras(b.agora().data, DIAS_PERIODO), ate: '' } });
});

module.exports.index = tela.rota('consultar as pré-listas', {}, async (req, res) => {
	res.json(await servico.consulta.listar(req.query, await contexto(req)));
});

module.exports.disponiveis = tela.rota('carregar as etiquetas disponíveis', {}, async (req, res) => {
	res.json({ data: await servico.consulta.disponiveis(await contexto(req)) });
});

module.exports.detalhe = tela.rota('carregar a pré-lista', {}, async (req, res) => {
	res.json(await servico.consulta.detalhe(req.params.id, await contexto(req)));
});

module.exports.xml = tela.rota('baixar o XML do PLP', {}, async (req, res) => {
	const r = await servico.consulta.xml(req.params.id, await contexto(req));
	res.set('Content-Type', 'application/xml; charset=utf-8').set('Content-Disposition', `attachment; filename="${r.nome.replace(/[^\w.-]/g, '')}"`).send(r.conteudo);
});

async function gravar(req, res, id) {
	const r = await servico.gravacao.salvar(id, (req.body || {}).etiquetas, await contexto(req));
	const antes = r.antes ? { etiquetas: await nomesEtiquetas(r.antes.itens) } : {};
	await auditoria.registrar(req, {
		tabela: 'pre_lista_postagem_objetos', entidade: 'Pré-lista de postagem', registroId: r.id, acao: r.antes ? 'A' : 'I',
		antes, depois: { etiquetas: await nomesEtiquetas(r.depois.itens) }, rotulos: ROTULOS,
		descricao: r.antes ? `Pré-lista de postagem ${r.id} alterada` : `Pré-lista de postagem ${r.id} incluída`,
	});
	return res.status(r.antes ? 200 : 201).json({ id: r.id, etiquetas: r.depois.itens.length, message: r.antes ? 'Pré-lista alterada.' : `Pré-lista ${r.id} gravada.` });
}

module.exports.novo = tela.rota('gravar a pré-lista', {}, (req, res) => gravar(req, res, null));
module.exports.alterar = tela.rota('gravar a pré-lista', {}, (req, res) => gravar(req, res, req.params.id));

module.exports.excluir = tela.rota('excluir a pré-lista', {}, async (req, res) => {
	const r = await servico.gravacao.excluir(req.params.id, await contexto(req));
	await auditoria.registrar(req, {
		tabela: 'pre_lista_postagem_objetos', entidade: 'Pré-lista de postagem', registroId: r.antes.id, acao: 'E',
		antes: { etiquetas: codigos(r.itens) }, depois: {}, rotulos: ROTULOS, descricao: `Pré-lista de postagem ${r.antes.id} excluída`,
	});
	return res.json({ excluido: r.antes.id, message: 'Pré-lista excluída.' });
});

module.exports.retirarDaIntegracao = tela.rota('retirar as etiquetas da integração', {}, async (req, res) => {
	const r = await servico.gravacao.retirarDaIntegracao((req.body || {}).etiquetas, await contexto(req));
	// O mesmo texto do log do desktop, uma linha por etiqueta
	await tela.logsDesktop(req, r.etiquetas.map((e) => `A etiqueta de rastreio foi removida das pré-lista de postagens dos correios ${e.codigo}`));
	return res.json({ etiquetas: r.etiquetas, message: `${r.etiquetas.length} etiqueta(s) retirada(s) da integração com os Correios.` });
});
