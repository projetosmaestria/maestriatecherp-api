const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const debitos = require('../../services/fiscal/debito_cbs');

/*
 * Contábil e Escrita > Débitos de CBS: só a parte HTTP (permissão, leitura da requisição, auditoria e resposta).
 * Regras em services/fiscal/debito_cbs. Rotas /debito_cbs. Permissão 1060; a credencial da Receita é a dos créditos (1052.06).
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; Relatórios &gt; 1060 - Débitos de CBS';
const FUNCOES = {
	'1060.01': ['Consultar', 'consultar os débitos de CBS'],
	'1060.02': ['Buscar na Receita', 'buscar os débitos na Receita'],
	'1060.03': ['Justificar divergência', 'justificar divergências dos débitos'],
};
const LOG_DOC = { tabela: 'debito_cbs_documento', entidade: 'Débito de CBS', rotulos: { justificado: 'Divergência justificada', justificativa: 'Justificativa', situacao: 'Situação justificada' } };

async function permitido(req, res, codigo) {
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	const [funcao, acao] = FUNCOES[codigo];
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao} (${codigo})</small>`, permissao: codigo });
	return false;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	// licenca: false = Apuração CBS não contratada para a raiz (403); licenca_indisponivel = a Xkey não respondeu (503)
	if (erro && erro.status >= 400 && erro.status < 600) return res.status(erro.status).json({ message: erro.message, erros: erro.erros || [erro.message], ...(erro.licenca !== undefined ? { licenca: erro.licenca } : {}), ...(erro.licenca_indisponivel ? { licenca_indisponivel: true } : {}) });
	console.error(`Débitos de CBS: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

/** Handler com a permissão e o tratamento de erro. */
const rota = (codigo, contexto, rotina) => async (req, res) => {
	if (!await permitido(req, res, codigo)) return;
	try { res.json(await rotina(req)); } catch (erro) { responderErro(res, erro, contexto); }
};

const invalido = (mensagem) => new debitos.estrutura.ErroDebito(422, mensagem);

module.exports.filtros = async function (req, res) {
	try {
		const e = await debitos.estrutura.exigir();
		const opcoes = debitos.catalogo.opcoes();
		const campos = catalogoPublico(debitos.catalogo.campos(e)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos, atalhos: debitos.catalogo.ATALHOS });
	} catch (erro) { responderErro(res, erro, 'carregar os filtros avançados'); }
};

module.exports.index = rota('1060.01', 'carregar os débitos', async (req) => {
	const e = await debitos.estrutura.exigir();
	const catalogo = debitos.catalogo.colunas(e);
	const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
	return debitos.consulta.listar(req, req.query, { extras: pedidas.filter((c) => catalogo[c].sql) });
});

module.exports.read = rota('1060.01', 'carregar o documento', (req) => debitos.consulta.detalhe(req, Number(req.params.id)));

/** Empresas liberadas e a situação das buscas (topo da tela). */
module.exports.estado = rota('1060.01', 'carregar a situação das buscas', async (req) => ({
	empresas: await debitos.consulta.empresas(req), bases: await debitos.receita.estado(req),
}));

module.exports.buscas = rota('1060.01', 'carregar o histórico das buscas', async (req) => ({ data: await debitos.receita.historico(req, req.query.limit) }));

/** POST { de, ate, apos } — um lote da leitura dos documentos emitidos; a tela repete até restantes = 0. */
module.exports.sincronizar = rota('1060.01', 'ler os documentos emitidos', (req) => {
	const corpo = req.body || {};
	const { de, ate } = debitos.consulta.periodo(corpo);
	if (ate < de) throw invalido('A data final é menor que a inicial.');
	return debitos.sincronizacao.sincronizar({ de, ate, apos: corpo.apos });
});

/** POST { ids, justificar: true|false, justificativa } */
module.exports.justificar = rota('1060.03', 'justificar os documentos', async (req) => {
	const corpo = req.body || {};
	const marcar = corpo.justificar === true || corpo.justificar === 'S';
	const r = await debitos.consulta.justificar(req, corpo.ids, marcar, corpo.justificativa);
	for (const d of r.mudam) {
		await auditoria.registrar(req, {
			...LOG_DOC, registroId: d.id, acao: 'A', descricao: `${d.modelo_rotulo || 'Documento'} ${d.numero}${d.destinatario ? ` de ${d.destinatario}` : ''}`,
			antes: { justificado: d.justificado ? 'Sim' : 'Não', justificativa: d.justificativa, situacao: d.justificado ? d.situacao_rotulo : '' },
			depois: { justificado: marcar ? 'Sim' : 'Não', justificativa: r.motivo, situacao: marcar ? d.situacao_rotulo : '' },
		});
	}
	const n = r.mudam.length;
	const sobra = r.ignorados ? ` ${r.ignorados} sem divergência ${r.ignorados === 1 ? 'ficou' : 'ficaram'} de fora.` : '';
	const qtd = `${n} ${n === 1 ? 'documento' : 'documentos'}`;
	const feito = marcar ? `${qtd} ${n === 1 ? 'justificado' : 'justificados'}.` : `${qtd} de volta às pendências.`;
	return { alterados: n, message: n ? `${feito}${sobra}` : 'Nada mudou: os documentos já estavam assim.' };
});

/** GET /:id/xml — arquivo XML autorizado do documento. */
module.exports.xml = async function (req, res) {
	if (!await permitido(req, res, '1060.01')) return;
	try {
		const { nome, xml } = await debitos.consulta.xml(req, Number(req.params.id) || 0);
		res.set('Content-Type', 'application/xml; charset=utf-8');
		res.set('Content-Disposition', `attachment; filename="${nome}"`);
		res.send(xml);
	} catch (erro) { responderErro(res, erro, 'baixar o XML'); }
};

module.exports.buscar = rota('1060.02', 'buscar os débitos na Receita', async (req) => {
	const r = await debitos.receita.solicitar(String((req.body || {}).base || ''), { req });
	return { ...r, message: 'Solicitação enviada. A Receita prepara o arquivo e a tela atualiza quando ele chegar.' };
});

module.exports.verificar = rota('1060.01', 'conferir a busca', async (req) => {
	const id = Number(req.params.id) || 0;
	if (!await debitos.receita.pertence(req, id)) throw new debitos.estrutura.ErroDebito(404, 'Busca não encontrada.');
	const r = await debitos.receita.verificar(id);
	// Quem está na tela vê o resultado; os alertas dos documentos vão para todos que consultam os débitos
	if (r.situacao === 'CONCLUIDA' && r.ids && r.ids.length) await debitos.avisos.alertasDaBusca(r.base, r.ids, id).catch((e) => console.error('[débitos CBS] alertas:', e.message));
	const { ids, ...resposta } = r;
	return resposta;
});
