const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/geral/regra_pis_cofins_cte');

/*
 * Venda e Faturamento > Tributações > Regras de PIS/COFINS do CT-e (TFRMConsultaRegraPISCOFINSCTe /
 * TFrmCadastroRegraPISCOFINSCTe do desktop): só a parte HTTP (permissão, leitura da requisição, resposta e log). As
 * regras ficam em services/geral/regra_pis_cofins_cte.
 *
 *   GET    /regra_pis_cofins_cte            listagem (713.01)
 *   GET    /regra_pis_cofins_cte/filtros    catálogo do filtro avançado e as opções da tela
 *   GET    /regra_pis_cofins_cte/:id        regra completa (713.01)
 *   POST   /regra_pis_cofins_cte            nova (713.02)
 *   PUT    /regra_pis_cofins_cte/:id        alterar (713.03)
 *   DELETE /regra_pis_cofins_cte/:ids       excluir, tudo ou nada (713.04)
 *
 * Empresas (filiais): o usuário vê as regras de todas as empresas e as das empresas liberadas a ele
 * (utils/filiais_usuario.js); a de outra empresa responde 404. O cálculo do imposto não muda.
 */

const PERMISSOES = {
	consultar: ['713.01', 'Consulta', 'consultar as regras de PIS/COFINS do CT-e'],
	nova: ['713.02', 'Nova', 'cadastrar regras de PIS/COFINS do CT-e'],
	alterar: ['713.03', 'Alterar', 'alterar regras de PIS/COFINS do CT-e'],
	excluir: ['713.04', 'Excluir', 'excluir regras de PIS/COFINS do CT-e'],
};
// 713 entra na árvore de Permissões de Acesso do SAX Web pelo scripts_banco/script_permissoes_cte_itens_servico.sql
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Legislações &gt; Federais &gt; 713 - Regras de PIS/COFINS do CT-e';
const SEM_TABELA = 'Este banco ainda não tem as tabelas das regras de PIS/COFINS do CT-e. Atualize o SAX desktop e abra a tela de novo.';

const ROTULOS = { descricao: 'Descrição', empresa: 'Empresa', aliquotas: 'Alíquotas', emitente: 'Emitente', destinatario: 'Destinatário', ufs: 'UFs de fim' };
const LOG = { tabela: 'regra_pis_cofins_cte', entidade: 'Regra de PIS/COFINS do CT-e', rotulos: ROTULOS };
const t = servico.tabelas;

async function permitido(req, res, chave) {
	const [codigo, funcao, acao] = PERMISSOES[chave];
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao} (${codigo})</small>`, permissao: codigo });
	return false;
}

const tabelaAusente = (e) => /regra_pis_cofins_cte/.test(String(e && e.message)) && /doesn't exist|ER_NO_SUCH_TABLE/.test(String(e && (e.message + (e.original ? e.original.code : ''))));

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) {
		const extra = erro.detalhes && !Array.isArray(erro.detalhes) ? erro.detalhes : {};
		return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message], ...extra });
	}
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	if (tabelaAusente(erro)) return res.status(422).json({ message: SEM_TABELA, erros: [SEM_TABELA] });
	console.error(`Regras de PIS/COFINS do CT-e: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;

/** Regra como aparece no log: uma linha por parte. */
function paraLog(r) {
	if (!r) return null;
	const tx = r.textos;
	return { descricao: r.descricao, empresa: tx.empresa, aliquotas: tx.aliquotas.texto, emitente: tx.emitente, destinatario: tx.destinatario, ufs: r.ufs_destino.join(', ') };
}

module.exports.index = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const catalogo = servico.catalogo.colunas();
		const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
		res.json(await servico.listar(req.query, { extras: pedidas.filter((c) => catalogo[c].sql), filiais: await filiais.permitidas(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as regras de PIS/COFINS do CT-e');
	}
};

module.exports.filtros = async function (req, res) {
	try {
		const empresas = await servico.opcoesEmpresas(await filiais.permitidas(req)).catch(() => []);
		const opcoes = servico.catalogo.opcoesFiltro(empresas);
		const campos = catalogoPublico(servico.catalogo.campos()).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({
			campos, atalhos: servico.catalogo.ATALHOS, empresas,
			tela: {
				condicoes: t.CONDICOES.map((c) => ({ parte: c.parte, campo: c.campo, rotulo: c.rotulo, opcoes: c.dominio })), ufs: t.UFS,
				tamanho_descricao: servico.regras.TAMANHO_DESCRICAO,
			},
		});
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros avançados');
	}
};

module.exports.read = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const r = await servico.ler(codigoDe(req.params.id), null, { filiais: await filiais.permitidas(req) });
		if (!r) return res.status(404).json({ message: 'Regra de PIS/COFINS do CT-e não encontrada.' });
		res.json({ ...r, historico_id: helper.verificarCodificarPk(r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'carregar a regra de PIS/COFINS do CT-e');
	}
};

async function gravar(req, res, id) {
	if (!await permitido(req, res, id ? 'alterar' : 'nova')) return;
	try {
		const { antes, depois } = await servico.gravar(id, req.body || {}, { filiais: await filiais.permitidas(req) });
		const nome = `${depois.codigo} - ${depois.descricao}`;
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: antes ? 'A' : 'I', antes: paraLog(antes), depois: paraLog(depois), descricao: nome });
		res.status(antes ? 200 : 201).json({ codigo: depois.codigo, historico_id: helper.verificarCodificarPk(depois.codigo), message: `Regra ${nome} gravada.` });
	} catch (erro) {
		responderErro(res, erro, 'gravar a regra de PIS/COFINS do CT-e');
	}
}
module.exports.create = (req, res) => gravar(req, res, 0);
module.exports.update = (req, res) => gravar(req, res, codigoDe(req.params.id));

module.exports.delete = async function (req, res) {
	if (!await permitido(req, res, 'excluir')) return;
	try {
		const excluidas = await servico.excluir(String(req.params.id).split(',').map(codigoDe).filter((n) => n > 0), { filiais: await filiais.permitidas(req) });
		for (const r of excluidas) await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'E', antes: paraLog(r), descricao: `${r.codigo} - ${r.descricao}` });
		res.json({ message: `${excluidas.length} regra(s) de PIS/COFINS do CT-e excluída(s).`, excluidas: excluidas.map((r) => r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'excluir as regras de PIS/COFINS do CT-e');
	}
};

module.exports.paraLog = paraLog;
