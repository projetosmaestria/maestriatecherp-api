const { textoBanco } = require('../../utils/texto_banco');
const { QueryTypes } = require('sequelize');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Tarefas ligadas a um título a receber ou a pagar (decisões 8 a 18 de docs/promessas_tarefas/01_levantamento.md).
 * É a mesma tarefa de Projetos/CRM (publico.projeto_tarefa), com o dono em CRM_TIPO e CRM_ID:
 *   'R' recebimento (ct_receb)   'G' pagamento (ct_pagar; 'P' já é a origem "projeto" em todo o módulo de tarefas)
 * As regras comuns ficam em controllers/crm/oportunidade_tarefas.js; aqui, o que é do título: ler o título visível ao
 * usuário, a condição SQL dos títulos visíveis e o título e a descrição que a tarefa recebe por padrão.
 *
 * Visibilidade: a mesma das telas de Recebimentos e de Pagamentos (empresas liberadas, vendedor/departamento, origem,
 * baixados, lista de fornecedores e aprovação). Os controllers são carregados na hora (dependência circular).
 */

const PUB = () => bancoEmpresa.banco('publico');
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements = {}, transaction) => ((transaction && transaction.sequelize) || require('../../databases/sq_publico'))
	.query(sql, { replacements, type: QueryTypes.SELECT, transaction });

const receber = () => require('../../controllers/financeiro/contas_receber');
const pagar = () => require('../../controllers/financeiro/contas_pagar');
const filiais = () => require('../../utils/filiais_usuario');
const fornecedorColaborador = () => require('../../utils/fornecedor_colaborador');
const aprovacaoPagar = () => require('../../utils/aprovacao_pagar');
const alcada = () => require('./alcada/motor');

const TITULOS = { R: 'Recebimento', G: 'Pagamento' };
const MAX_LOTE = 100;
const texto = (v) => textoBanco(v).replace(/\r\n?/g, '\n').trim();

// Pessoa do título: cliente (apelido ou nome) ou fornecedor (fantasia ou razão social)
const PESSOA = {
	R: (a) => `(SELECT COALESCE(NULLIF(TRIM(pt.APELIDO), ''), TRIM(pt.NOME)) FROM ${PUB()}.cad_clie pt WHERE pt.CODIGO = ${a}.CLIENTE)`,
	G: (a) => `(SELECT COALESCE(NULLIF(TRIM(pt.NOME_FANTASIA), ''), TRIM(pt.RAZAO_SOCIAL)) FROM ${PUB()}.cad_forn pt WHERE pt.CODIGO = ${a}.FORNECEDOR)`,
};
const TABELA = { R: () => `${FIN()}.ct_receb`, G: () => `${FIN()}.ct_pagar` };

/** Documento e pessoa do título da tarefa ("NF 120/1 · Padaria Exemplo"), para nomeSql da origem. */
const nomeSql = (tipo, coluna) => `(SELECT CONCAT_WS(' · ', NULLIF(TRIM(tt.DOCUMENTO), ''), ${PESSOA[tipo]('tt')}) FROM ${TABELA[tipo]()} tt WHERE tt.CODIGO = ${coluna})`;

/**
 * Condição SQL (sem o " AND " inicial; '' = todos) dos títulos visíveis ao usuário, para o apelido da tabela do
 * título. É a regra da listagem de cada tela.
 */
async function condicaoVisiveis(req, tipo, a) {
	const partes = [];
	const juntar = (sql) => { const s = String(sql || '').trim().replace(/^AND\s+/i, ''); if (s) partes.push(s); };
	juntar(await filiais().condicao(req, `${a}.FILIAL`));
	if (tipo === 'R') {
		juntar(receber().condicaoAcesso(await receber().acessoRecebimentos(req), a));
	} else {
		juntar(await fornecedorColaborador().condicao(req, `${a}.FORNECEDOR`));
		juntar(await pagar().condicaoOrigem(req, a));
		const aprovacao = await aprovacaoPagar().condicao(req, { liberado: `${a}.LIBERADO_PAGAMENTO`, filial: `${a}.FILIAL` });
		if (aprovacao) {
			// O aprovador da alçada vê os títulos da cadeia dele mesmo sem a 115.23
			const cadeia = (await alcada().titulosDoAprovador(req.userId)).map(Number).filter((c) => c > 0);
			partes.push(cadeia.length ? `(${aprovacao} OR ${a}.CODIGO IN (${cadeia.join(',')}))` : aprovacao);
		}
	}
	return partes.join(' AND ');
}

/** Títulos visíveis ao usuário, na ordem pedida: [{ codigo, documento, pessoa, empresa, vencimento, historico }]. */
async function lerVisiveis(req, tipo, codigos, transaction) {
	const lista = [...new Set((codigos || []).map((c) => Number(c) || 0).filter((c) => c > 0))];
	if (!lista.length || !TITULOS[tipo]) return [];
	const condicao = await condicaoVisiveis(req, tipo, 'tt');
	const linhas = await consultar(`SELECT tt.CODIGO codigo, TRIM(tt.DOCUMENTO) documento, tt.FILIAL empresa, DATE_FORMAT(tt.VENCIMENTO, '%Y-%m-%d') vencimento,
			tt.HISTORICO historico, ${PESSOA[tipo]('tt')} pessoa
		FROM ${TABELA[tipo]()} tt WHERE tt.CODIGO IN (:lista)${condicao ? ` AND ${condicao}` : ''}`, { lista }, transaction);
	const porCodigo = new Map(linhas.map((l) => [Number(l.codigo), l]));
	return lista.filter((c) => porCodigo.has(c)).map((c) => {
		const l = porCodigo.get(c);
		return { codigo: c, documento: texto(l.documento), pessoa: texto(l.pessoa), empresa: Number(l.empresa) || null, vencimento: l.vencimento || null, historico: texto(l.historico) };
	});
}

/** O título ainda existe (sem conferir a visibilidade): a tarefa de título já excluído fica com quem participa dela. */
async function existe(tipo, codigo) {
	const [t] = await consultar(`SELECT tt.CODIGO codigo FROM ${TABELA[tipo]()} tt WHERE tt.CODIGO = :codigo`, { codigo: Number(codigo) || 0 });
	return !!t;
}

const descricaoDe = (t) => [t.documento, t.pessoa].filter(Boolean).join(' · ').slice(0, 150);
/** Título e descrição da tarefa como o desktop preenche: "Recebimento <documento>" e o histórico do título. */
const padrao = (tipo, t) => ({ titulo: `${TITULOS[tipo]} ${t.documento || t.codigo}`.slice(0, 200), descricao: t.historico });

module.exports = { TITULOS, MAX_LOTE, nomeSql, condicaoVisiveis, lerVisiveis, existe, descricaoDe, padrao };
