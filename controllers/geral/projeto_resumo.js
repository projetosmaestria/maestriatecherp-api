const { QueryTypes } = require('sequelize');
const db = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const fornecedorColaborador = require('../../utils/fornecedor_colaborador');

/*
 * Números do projeto para a prévia da listagem (GET /projeto/:id/resumo) e o realizado do planejamento no cadastro
 * (GET /projeto/:id). Como a aba Resumo do desktop (PROJETO/uProjetosUtils.pas): pago = títulos com valor pago,
 * a pagar = sem valor pago (o mesmo para receber); orçamentos/pedidos do projeto, faturados (FI/FP) e não faturados,
 * só com os produtos marcados para o resumo quando PRODUTOS_PARA_RESUMO_PROJETOS = S.
 *
 * Diferente do desktop (que não filtrava): só as empresas liberadas ao usuário, as regras de visibilidade de cada tela
 * (contas a receber: vendedor/origem; contas a pagar: lista de fornecedores do colaborador; vendas: empresa/setor e
 * "ver de outros vendedores") e títulos agrupados contados uma vez (o de origem, com AGRUP_DESTINO, fica fora).
 * Bloco sem a permissão da tela de origem volta { bloqueado: true, mensagem } com o caminho.
 */

const FIN = () => bancoEmpresa.banco('financeiro');
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements) => db.query(sql, { replacements, type: QueryTypes.SELECT });

const PERMISSOES = {
	pagar: { codigo: '115.01', acao: 'consultar o contas a pagar', caminho: 'Aba Financeiro &gt; Pagamentos &gt; Lançamentos/baixas &gt; 115 - Geral &gt; Marcar Consultar (115.01)' },
	receber: { codigo: '102.01', acao: 'consultar o contas a receber', caminho: 'Aba Financeiro &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral &gt; Marcar Consultar (102.01)' },
	vendas: {
		codigo: '017.03 ou 019.03', acao: 'consultar orçamentos e pedidos de venda',
		caminho: 'Aba Venda e Faturamento &gt; Venda &gt; 017 - Contratos (em aberto)/Orçamentos/Ordens de serviço &gt; Marcar Consultar Orçamentos (017.03), ou 019 - Contratos (finalizados)/Pedidos &gt; Marcar Consultar Pedidos (orig. de Orçamentos) (019.03)',
	},
};
const bloqueado = (p) => ({
	bloqueado: true,
	mensagem: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; ${p.caminho}</small>`,
});
const valor = (v) => Math.round((Number(v) || 0) * 100) / 100;

// Somas de um título (apelido x): total, pago (com valor pago), em aberto e vencido em aberto
const SOMAS = `COUNT(*) titulos, COALESCE(SUM(x.VALOR), 0) total,
	COALESCE(SUM(IF(x.VALOR_PAGO > 0, x.VALOR, 0)), 0) pago, COALESCE(SUM(IF(x.VALOR_PAGO > 0, 0, x.VALOR)), 0) aberto,
	COALESCE(SUM(IF(x.VALOR_PAGO <= 0 AND x.VENCIMENTO > '1900-01-01' AND x.VENCIMENTO < CURDATE(), x.VALOR, 0)), 0) vencido`;
const numeros = (l = {}) => ({ titulos: Number(l.titulos) || 0, total: valor(l.total), pago: valor(l.pago), aberto: valor(l.aberto), vencido: valor(l.vencido) });

/** Contas a pagar e a receber do projeto (realizado do planejamento): { pagar, receber, saldo }. */
async function financeiro(req, codigo) {
	const filial = await filiais.condicao(req, 'x.FILIAL');
	let pagar;
	if (!(await helper.verificarPermissao(PERMISSOES.pagar.codigo, req.userId))) pagar = bloqueado(PERMISSOES.pagar);
	else {
		const fornecedores = await fornecedorColaborador.condicao(req, 'x.FORNECEDOR');
		const [l] = await consultar(`SELECT ${SOMAS} FROM ${FIN()}.ct_pagar x
			WHERE x.ID_PROJETO = :codigo AND IFNULL(x.AGRUP_DESTINO, 0) = 0${filial}${fornecedores}`, { codigo }); // baixas-somente-leitura
		pagar = numeros(l);
	}

	let receber;
	const receberTela = require('../financeiro/contas_receber');
	const acesso = await receberTela.acessoRecebimentos(req);
	if (!acesso.permitido) receber = bloqueado(PERMISSOES.receber);
	else {
		const [l] = await consultar(`SELECT ${SOMAS} FROM ${FIN()}.ct_receb x
			WHERE x.ID_PROJETO = :codigo AND IFNULL(x.AGRUP_DESTINO, 0) = 0${filial}${receberTela.condicaoAcesso(acesso, 'x')}`,
		{ codigo, usuario: Number(req.userId) || 0 }); // baixas-somente-leitura
		receber = { ...numeros(l), so_os_seus: !!acesso.restritoAoProprio };
	}
	const saldo = pagar.bloqueado || receber.bloqueado ? null : valor(receber.pago - pagar.pago);
	return { pagar, receber, saldo };
}

/** Orçamentos/pedidos do projeto (cad_orca.ID_PROJETO ou PROJETO_SERVICO_ID), com a visibilidade de Vendas. */
async function vendas(req, codigo, produtosResumo) {
	const pode = (c) => helper.verificarPermissao(c, req.userId);
	const [orcamentos, pedidos] = await Promise.all([pode('017.03'), pode('019.03')]);
	if (!orcamentos && !pedidos) return bloqueado(PERMISSOES.vendas);
	const usuario = Number(req.userId) || 0;
	const outros = (await pode('017.13')) || (await pode('019.09'));
	const regrasVenda = require('../vendas/pedido_venda_parametros');
	const condicoes = [':codigo IN (c.ID_PROJETO, c.PROJETO_SERVICO_ID)', "c.TIPO IN ('1', '2', '3')"];
	if (!outros) condicoes.push('(c.VENDEDOR = :usuario OR c.TECNICO_EXECUCAO_OS_ID = :usuario OR c.TECNICO_ORCAMENTO_OS_ID = :usuario)');
	// Só os em aberto (017.03) ou só os pedidos (019.03), conforme a permissão
	if (!orcamentos) condicoes.push("c.SITUACAO IN ('AI', 'AP', 'FP', 'FI', 'BM')");
	if (!pedidos) condicoes.push("c.SITUACAO IN ('EA', 'RE')");
	if (produtosResumo) {
		condicoes.push(`EXISTS (SELECT 1 FROM ${PRI()}.pro_orca po JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = po.PRODUTO AND pr.SELECIONADO_RESUMO_PROJETOS = 'S' WHERE po.ORCAMENTO = c.CODIGO)`);
	}
	const visivel = await regrasVenda.visibilidade(req, 'c');
	const [l] = await consultar(`SELECT COUNT(*) quantidade, COALESCE(SUM(c.TOTAL_GERAL), 0) valor_total,
			SUM(c.SITUACAO IN ('FI', 'FP')) faturados, COALESCE(SUM(IF(c.SITUACAO IN ('FI', 'FP'), c.TOTAL_GERAL, 0)), 0) valor_faturados,
			SUM(c.SITUACAO IN ('EA', 'RE')) em_aberto, SUM(c.SITUACAO IN ('AI', 'AP')) aprovados, SUM(c.SITUACAO = 'CA') cancelados
		FROM ${PRI()}.cad_orca c WHERE ${condicoes.join(' AND ')}${visivel}`, { codigo, usuario });
	const quantidade = Number(l && l.quantidade) || 0;
	const faturados = Number(l && l.faturados) || 0;
	return {
		quantidade, faturados, nao_faturados: quantidade - faturados, em_aberto: Number(l && l.em_aberto) || 0,
		aprovados: Number(l && l.aprovados) || 0, cancelados: Number(l && l.cancelados) || 0,
		valor_total: valor(l && l.valor_total), valor_faturados: valor(l && l.valor_faturados),
		so_os_seus: !outros, so_produtos_do_resumo: !!produtosResumo,
	};
}

/** Atividades do projeto (cadastro compartilhado, sem empresa): andamento e vencidas. */
async function atividades(codigo) {
	const [l] = await consultar(`SELECT COUNT(*) total,
			SUM(a.DATA_FIM_REAL > '1900-01-01') concluidas,
			SUM(a.DATA_INICIO_REAL > '1900-01-01' AND NOT (a.DATA_FIM_REAL > '1900-01-01')) em_andamento,
			SUM(NOT (a.DATA_INICIO_REAL > '1900-01-01') AND NOT (a.DATA_FIM_REAL > '1900-01-01')) nao_iniciadas,
			SUM(NOT (a.DATA_FIM_REAL > '1900-01-01') AND a.DATA_FIM_ESTIMADO > '1900-01-01' AND a.DATA_FIM_ESTIMADO < CURDATE()) vencidas
		FROM ${PUB()}.projeto_atividades a WHERE a.LIG_ID_PROJETO = :codigo`, { codigo });
	return Object.fromEntries(['total', 'concluidas', 'em_andamento', 'nao_iniciadas', 'vencidas'].map((k) => [k, Number(l && l[k]) || 0]));
}

const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const dias = (de, ate) => Math.round((Date.parse(ate) - Date.parse(de)) / 86400000);

/** Resposta do GET /projeto/:id/resumo a partir do projeto já carregado (controllers/geral/projeto.js). */
async function montar(req, p, regras) {
	const h = hoje();
	const atrasado = !!(p.data_fim_estimado && !p.data_fim_real && p.data_fim_estimado < h);
	const [fin, vend, ativ] = await Promise.all([financeiro(req, p.id_projeto), vendas(req, p.id_projeto, regras.produtos_resumo), atividades(p.id_projeto)]);
	return {
		codigo: p.id_projeto, descricao: p.descricao, ativo: p.ativo,
		status: p.lig_id_status ? { codigo: p.lig_id_status, nome: p.nome_status || null } : null,
		cliente: p.lig_id_cliente > 0 ? { codigo: p.lig_id_cliente, nome: p.nome_cliente || null } : null,
		responsavel: p.lig_id_responsavel > 0 ? { codigo: p.lig_id_responsavel, nome: p.nome_responsavel || null } : null,
		centro_custo: p.id_centrocusto > 0 ? { codigo: p.id_centrocusto, nome: p.nome_centro_custo || null } : null,
		fornecedor: p.fornecedor_id > 0 ? { codigo: p.fornecedor_id, nome: p.nome_fornecedor || null } : null,
		data_cadastro: p.data_cadastro, data_aprovacao: p.data_aprovacao,
		prazos: {
			inicio_estimado: p.data_inicio_estimado, fim_estimado: p.data_fim_estimado, inicio_real: p.data_inicio_real, fim_real: p.data_fim_real,
			atrasado, dias_atraso: atrasado ? dias(p.data_fim_estimado, h) : 0,
			andamento: p.data_fim_real ? 'concluido' : p.data_inicio_real ? 'em_andamento' : 'nao_iniciado',
		},
		implantacao: { visita_tecnica: p.data_visita_tecnica, survey: p.data_survey, projeto: p.data_projeto },
		planejamento: {
			esforco_estimado: p.esforco_estimado, esforco_real: p.esforco_real, custo_estimado: p.custo_estimado, custo_real: p.custo_real,
			receita_estimada: p.receita_estimada, receita_real: p.receita_real,
		},
		financeiro: fin,
		vendas: vend,
		atividades: ativ,
		interessados: p.interessados,
		clientes_vinculados: p.clientes_vinculados,
		cidades: p.cidades,
	};
}

module.exports = { financeiro, vendas, atividades, montar, PERMISSOES };
