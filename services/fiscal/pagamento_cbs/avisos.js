const b = require('../dfe/banco');
const notificacao = require('../../../utils/notificacao');
const { usuariosComPermissao } = require('../debito_cbs/avisos');
const { PRI } = require('./estrutura');
const regras = require('./regras');

/*
 * Avisos no sino de quem consulta os pagamentos (1063.01), decisão 15: busca automática que falhou, mais de 6 dias sem
 * busca e, uma vez por pagamento e motivo (gravado em cbs_pagamento.ALERTAS), título em aberto, sem DARF no SAX, valor
 * diferente, cliente com título a receber em aberto e recolhido e não abatido do fornecedor. Só no ambiente de produção
 * (os dados da produção restrita são fictícios).
 */

const PERMISSAO = '1063.01';
const LINK = 'accounting/cbs_payments';
const TITULOS = {
	TITULO_EM_ABERTO: 'Pagamentos de CBS: pago na Receita com o título em aberto',
	SEM_DARF_NO_SAX: 'Pagamentos de CBS: pagamento sem DARF no MaestriaTech',
	VALOR_DIFERENTE: 'Pagamentos de CBS: valor diferente do DARF',
	CLIENTE_RECEBER_ABERTO: 'Pagamentos de CBS: cliente recolheu a CBS e o título a receber está em aberto',
	NAO_ABATIDO: 'Pagamentos de CBS: recolhido e não abatido do fornecedor',
};
// Texto depois de "O DARF nº X" (um) e de "Os DARFs nº X, Y" (vários)
const MENSAGENS = {
	TITULO_EM_ABERTO: ['foi pago segundo a Receita, mas o título no contas a pagar continua em aberto. Confira e baixe o título (o MaestriaTech não baixa sozinho).',
		'foram pagos segundo a Receita, mas os títulos no contas a pagar continuam em aberto. Confira e baixe os títulos (o MaestriaTech não baixa sozinho).'],
	SEM_DARF_NO_SAX: ['foi pago sem um DARF gerado pelo MaestriaTech. Ligue o pagamento ao título do contas a pagar ou ao DARF certo.',
		'foram pagos sem um DARF gerado pelo MaestriaTech. Ligue cada pagamento ao título do contas a pagar ou ao DARF certo.'],
	VALOR_DIFERENTE: ['foi pago com valor diferente do DARF ou do título ligado. Confira o comprovante.', 'foram pagos com valor diferente do DARF ou do título ligado. Confira os comprovantes.'],
	CLIENTE_RECEBER_ABERTO: ['foi recolhido pelo cliente e o título a receber da nota está em aberto sem o desconto desse valor.',
		'foram recolhidos por clientes e os títulos a receber das notas estão em aberto sem o desconto desse valor.'],
	NAO_ABATIDO: ['foi recolhido pela empresa e o valor não foi abatido do título do fornecedor.', 'foram recolhidos pela empresa e o valor não foi abatido dos títulos dos fornecedores.'],
};

async function avisarQuemConsulta(aviso) {
	const usuarios = await usuariosComPermissao(PERMISSAO);
	for (const u of usuarios) await notificacao.criar(u, aviso).catch(() => {});
	return usuarios.length;
}

/** Depois de cada busca, ligação e conferência: um aviso por motivo com os pagamentos ainda não avisados por ele. */
async function avisarPagamentos(ids) {
	const lista = [...new Set((ids || []).map(Number).filter((n) => n > 0))];
	if (!lista.length) return 0;
	const linhas = await b.consultar(`SELECT ID, NUMERO_DARF, SITUACAO, ALERTAS FROM ${PRI}.cbs_pagamento WHERE ID IN (:lista) AND SITUACAO IN (:alerta) AND AMBIENTE = 'PRODUCAO'`,
		{ lista, alerta: regras.ALERTA });
	const novos = linhas.filter((l) => !regras.lerAlertas(l.ALERTAS).includes(l.SITUACAO));
	let avisos = 0;
	for (const motivo of regras.ALERTA) {
		const doMotivo = novos.filter((l) => l.SITUACAO === motivo);
		if (!doMotivo.length) continue;
		const um = doMotivo.length === 1;
		const numeros = doMotivo.slice(0, 5).map((l) => l.NUMERO_DARF).join(', ') + (doMotivo.length > 5 ? ` e mais ${doMotivo.length - 5}` : '');
		await avisarQuemConsulta({
			tipo: 'AVISO', titulo: TITULOS[motivo], link: LINK, situacao: 'E', registroTabela: 'cbs_pagamento', registroId: um ? Number(doMotivo[0].ID) : null,
			mensagem: `${um ? 'O DARF nº' : 'Os DARFs nº'} ${numeros} ${MENSAGENS[motivo][um ? 0 : 1]}`,
		});
		for (const l of doMotivo) await b.executar(`UPDATE ${PRI}.cbs_pagamento SET ALERTAS = :a WHERE ID = :id`, { a: regras.comAlerta(l.ALERTAS, motivo), id: l.ID });
		avisos += 1;
	}
	return avisos;
}

/** Rotina diária: raízes com credencial cuja última busca concluída de pagamentos ou de recolhimentos passou de 6 dias. */
async function avisarLacunas() {
	const linhas = await b.consultar(`SELECT C.CNPJ_BASE base, A.API api, DATEDIFF(NOW(), MAX(Q.CONCLUIDA_EM)) dias
		FROM ${PRI}.credito_ibscbs_configuracao C JOIN (SELECT 'PAGAMENTOS' API UNION ALL SELECT 'RECOLHIMENTOS') A
		LEFT JOIN ${PRI}.cbs_pagamento_consulta Q ON Q.CNPJ_BASE = C.CNPJ_BASE AND Q.API = A.API AND Q.SITUACAO = 'CONCLUIDA'
		WHERE C.CLIENT_ID IS NOT NULL AND C.CLIENT_SECRET IS NOT NULL AND C.AMBIENTE = 'PRODUCAO'
			AND (C.AGENDADO = 'S' OR EXISTS (SELECT 1 FROM ${PRI}.cbs_pagamento_consulta X WHERE X.CNPJ_BASE = C.CNPJ_BASE))
		GROUP BY C.CNPJ_BASE, A.API`);
	let avisados = 0;
	for (const l of linhas) {
		const dias = l.dias === null ? null : Number(l.dias);
		if (dias !== null && dias <= regras.DIAS_AVISO_LACUNA) continue;
		const nome = l.api === 'RECOLHIMENTOS' ? 'recolhimentos' : 'pagamentos';
		avisados += await avisarQuemConsulta({
			tipo: 'AVISO', titulo: `Pagamentos de CBS: ${nome} sem busca recente`, link: LINK, situacao: 'E',
			mensagem: dias === null
				? `Nenhuma busca de ${nome} da CBS foi concluída para o CNPJ ${l.base}. Busque na Receita pela tela Pagamentos de CBS.`
				: `A última busca de ${nome} da CBS do CNPJ ${l.base} foi há ${dias} dias. A Receita entrega só os últimos ${regras.DIAS_JANELA_RECEITA} dias de mudanças: busque logo para não ficar com lacuna.`,
		});
	}
	return avisados;
}

module.exports = { avisarQuemConsulta, avisarPagamentos, avisarLacunas, PERMISSAO, LINK };
