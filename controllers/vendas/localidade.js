const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/vendas/localidade');

/*
 * Venda e Faturamento > Cadastros > Localidades (TForm_Localidades / TCad_Localidade do desktop): só a parte HTTP.
 *
 *   GET    /localidade                    listagem; sem exigir 369.01: é a consulta do modal de busca de cidades de
 *                                         outras telas (ex.: cidades do projeto). A tela de Localidades confere 369.01
 *                                         no front e as gravações seguem com 369.02/03/04
 *   GET    /localidade/filtros            catálogo, estados e o estado da empresa
 *   GET    /localidade/ibge?uf=&texto=    busca na lista oficial do IBGE (369.02)
 *   GET    /localidade/conferencia        plano da conferência com o IBGE (369.01)
 *   POST   /localidade/conferencia        aplica o que foi marcado { incluir, nomes, capitais } (369.02 e 369.03)
 *   GET    /localidade/:id                localidade com o uso (369.01)
 *   POST   /localidade · PUT /localidade/:id · DELETE /localidade/:ids  (369.02, 369.03, 369.04)
 */

const PERMISSOES = {
	consultar: ['369.01', 'Consultar', 'consultar as localidades'],
	nova: ['369.02', 'Novo', 'cadastrar localidades'],
	alterar: ['369.03', 'Alterar', 'alterar localidades'],
	excluir: ['369.04', 'Excluir', 'excluir localidades'],
};
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 369 - Localidades';
const LOG = { tabela: 'municipios', entidade: 'Localidade', rotulos: { nome: 'Nome', uf: 'Estado', ibge: 'Código IBGE', localidade: 'Capital / interior', distancia_km: 'Distância (km)' } };

async function permitido(req, res, ...chaves) {
	for (const chave of chaves) {
		const [codigo, funcao, acao] = PERMISSOES[chave];
		if (await helper.verificarPermissao(codigo, req.userId)) continue;
		res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao} (${codigo})</small>`, permissao: codigo });
		return false;
	}
	return true;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) {
		const extra = erro.detalhes && !Array.isArray(erro.detalhes) ? erro.detalhes : {};
		return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message], ...extra });
	}
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	console.error(`Localidades: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

/** Envolve um handler: confere as permissões e trata o erro. */
const rota = (contexto, permissoes, fn) => async (req, res) => {
	if (permissoes.length && !await permitido(req, res, ...permissoes)) return;
	try { await fn(req, res); } catch (erro) { responderErro(res, erro, contexto); }
};

const idDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const paraLog = (l) => (l ? { nome: l.nome, uf: l.uf, ibge: l.ibge, localidade: l.localidade === 'CAPITAL' ? 'Capital' : 'Interior', distancia_km: l.distancia_km ?? '' } : null);
const registrar = (req, acao, antes, depois) => {
	const l = depois || antes;
	return auditoria.registrar(req, { ...LOG, registroId: l.id, acao, antes: paraLog(antes), depois: paraLog(depois), descricao: `${l.nome}/${l.uf} (${l.ibge})` });
};

// Consulta liberada (regra do CLAUDE.md: não bloquear na API o GET usado por modais de busca de outras telas)
module.exports.index = rota('carregar as localidades', [], async (req, res) => {
	res.json(await servico.listar(req.query));
});

module.exports.filtros = rota('carregar os filtros', [], async (req, res) => {
	const est = await servico.estrutura();
	const { estados, padrao } = await servico.estados();
	const campos = catalogoPublico(servico.catalogo.campos(est))
		.map((c) => (c.campo === 'uf' ? { ...c, opcoes: estados.map((e) => ({ valor: e.sigla, texto: `${e.sigla} - ${e.nome}` })) } : c));
	res.json({ campos, atalhos: servico.catalogo.ATALHOS, estados, uf_padrao: padrao, tem_distancia: est.distancia });
});


module.exports.ibge = rota('buscar no IBGE', ['nova'], async (req, res) => {
	const lista = await servico.buscarIbge(String(req.query.uf || '').toUpperCase(), req.query.texto);
	const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
	const limit = Math.min(parseInt(req.query.limit, 10) || 20, 100);
	res.json({ total: lista.length, data: lista.slice(offset, offset + limit) });
});

module.exports.read = rota('carregar a localidade', ['consultar'], async (req, res) => {
	const l = await servico.ler(idDe(req.params.id));
	if (!l) return res.status(404).json({ message: 'Localidade não encontrada.' });
	res.json({ ...l, historico_id: helper.verificarCodificarPk(l.id) });
});

const gravar = (novo) => rota('gravar a localidade', [novo ? 'nova' : 'alterar'], async (req, res) => {
	const { antes, depois, aviso } = await servico.gravar(novo ? 0 : idDe(req.params.id), req.body || {});
	await registrar(req, antes ? 'A' : 'I', antes, depois);
	res.status(antes ? 200 : 201).json({ id: depois.id, historico_id: helper.verificarCodificarPk(depois.id), aviso, message: `Localidade ${depois.nome}/${depois.uf} gravada.` });
});
module.exports.create = gravar(true);
module.exports.update = gravar(false);

module.exports.delete = rota('excluir as localidades', ['excluir'], async (req, res) => {
	const excluidas = await servico.excluir(String(req.params.id).split(',').map(idDe).filter((n) => n > 0));
	for (const l of excluidas) await registrar(req, 'E', l, null);
	res.json({ message: `${excluidas.length} localidade(s) excluída(s).`, excluidas: excluidas.map((l) => l.id) });
});

module.exports.previaConferencia = rota('conferir com o IBGE', ['consultar'], async (req, res) => {
	res.json(await servico.previaConferencia());
});

module.exports.aplicarConferencia = rota('aplicar a conferência com o IBGE', ['nova', 'alterar'], async (req, res) => {
	const r = await servico.aplicarConferencia(req.body || {});
	for (const l of r.incluidos) await registrar(req, 'I', null, { id: l.id, nome: l.nome, uf: l.uf, ibge: l.ibge, localidade: l.capital ? 'CAPITAL' : 'INTERIOR', distancia_km: null });
	for (const n of r.nomes) await registrar(req, 'A', { id: n.id, nome: n.atual, uf: n.uf, ibge: n.ibge }, { id: n.id, nome: n.oficial, uf: n.uf, ibge: n.ibge });
	for (const c of r.capitais) {
		await registrar(req, 'A', { id: c.id, nome: c.nome, uf: c.uf, ibge: c.ibge, localidade: c.para === 'CAPITAL' ? 'INTERIOR' : 'CAPITAL' }, { id: c.id, nome: c.nome, uf: c.uf, ibge: c.ibge, localidade: c.para });
	}
	const partes = [r.incluidos.length && `${r.incluidos.length} incluída(s)`, r.nomes.length && `${r.nomes.length} nome(s) corrigido(s)`, r.capitais.length && `${r.capitais.length} capital(is) ajustada(s)`].filter(Boolean);
	res.json({ ...r, message: `Conferência aplicada: ${partes.join(', ') || 'nada a mudar'}.${r.nao_incluidos.length ? ` ${r.nao_incluidos.length} não incluída(s): veja o motivo.` : ''}` });
});
