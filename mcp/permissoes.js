const { semHtml } = require('./limpeza');

/*
 * Aviso único do que ficou de fora de uma consulta do assistente de IA, em todas as ferramentas (campo `restricoes`):
 *
 *   { dado, motivo, permissao?, como_liberar, nada_aparece? }
 *
 * nada_aparece = verdadeiro quando, por causa dela, nenhum registro pode aparecer: a ferramenta não devolve total nem soma,
 * para o assistente não responder "não há" quando a pessoa só não pode ver.
 */
const COLABORADOR = 'Cadastros > Colaboradores';
const VENDA = 'Aba Venda e Faturamento';
const RECEBER = 'Aba Financeiro > Recebimentos > Lançamentos/baixas';
const PAGAR = 'Aba Financeiro > Pagamentos > Lançamentos/baixas';
const FILIAIS = `Peça a um supervisor a liberação em ${COLABORADOR} > Liberação de filial.`;

const CAMINHOS = {
	'001.01': `${VENDA} > Cadastros > Clientes > 001 - Cadastro > Consultar`,
	'001.18': `${VENDA} > Cadastros > Clientes > 001 - Cadastro > Ver clientes de outros vendedores`,
	'002.01': `${VENDA} > Cadastros > 002 - Fornecedores > Consultar`,
	'009.01': `${VENDA} > Cadastros > Produtos > 009 - Cadastro > Consultar`,
	'017.03': `${VENDA} > Venda > 017 - Contratos (em aberto)/Orçamentos/Ordens de serviço > Consultar Orçamentos`,
	'017.04': `${VENDA} > Venda > 017 - Contratos (em aberto)/Orçamentos/Ordens de serviço > Consultar Ordens de Serviços`,
	'017.13': `${VENDA} > Venda > 017 - Contratos (em aberto)/Orçamentos/Ordens de serviço > Ver Contratos/Orçamentos/O.S. de outros vendedores/técnicos`,
	'019.03': `${VENDA} > Venda > 019 - Contratos (finalizados)/Pedidos > Consultar Pedidos (orig. de Orçamentos)`,
	'019.04': `${VENDA} > Venda > 019 - Contratos (finalizados)/Pedidos > Consultar Pedidos (orig. de Ordens de Serviços)`,
	'019.09': `${VENDA} > Venda > 019 - Contratos (finalizados)/Pedidos > Ver Contratos/Pedidos de outros vendedores/técnicos`,
	'027.01': `${VENDA} > Compra > 027 - Orçamentos > Consultar`,
	'028.01': `${VENDA} > Compra > 028 - Pedidos > Consultar`,
	'102.01': `${RECEBER} > 102 - Geral > Consultar`,
	'102.14': `${RECEBER} > 102 - Geral > Ver recebimentos de outros vend. mesmo Departamento`,
	'102.39': `${RECEBER} > 102 - Geral > Ver recebimentos de outros vendedores de todos Departamentos`,
	'115.01': `${PAGAR} > 115 - Geral > Consultar`,
	'115.23': `${PAGAR} > 115 - Geral > Visualizar pagamento sem aprovação`,
	'141.07': `${RECEBER} > 141 - Provenientes de faturamento > Visualizar`,
	'142.04': `${RECEBER} > 142 - Baixados`,
	'143.07': `${PAGAR} > 143 - Provenientes de faturamento > Visualizar`,
	'146.01': 'Aba Financeiro > Cadastros > 146 - Centros de custo > Consultar',
	'149.01': 'Aba Financeiro > Movimentação > 149 - Análise financeira > Acessar',
	'154.01': `${RECEBER} > 154 - Cadastrados manualmente > Visualizar`,
	'162.01': `${PAGAR} > 162 - Visualizar pagamentos cadastrados manualmente > Visualizar`,
	'342.01': `${VENDA} > Relatório Gerencial > 342 - Relatório de resumo de faturamentos > Acessar`,
	'343.01': `${VENDA} > Compra > 343 - Solicitações de compra > Consultar`,
	'400.12': 'Aba PPCP > Cadastro > 400 - Lista de Operações > Visualiza todas as produções',
	'424.01': 'Aba PPCP > Cadastro > 424 - Ordem de Produção > Consultar',
};

const caminhoDe = (codigo) => (CAMINHOS[codigo] ? `${CAMINHOS[codigo]} (${codigo})` : codigo);

/** "Peça a um supervisor..." para um ou mais códigos; juncao = ' ou ' (basta um) ou ' e ' (precisa de todos). */
const comoLiberar = (codigos, juncao = ' ou ') => `Peça a um supervisor a liberação em ${COLABORADOR} > Permissões de Acesso > ${codigos.map(caminhoDe).join(juncao)}.`;

/** Restrição por falta de permissão. */
const falta = (dado, motivo, codigos, { nada = false, juncao } = {}) => ({
	dado, motivo, permissao: codigos.join(juncao || ' ou '), como_liberar: comoLiberar(codigos, juncao), ...(nada ? { nada_aparece: true } : {}),
});

/** Aviso das telas ("Você não tem permissão para... Solicite a um supervisor a liberação no caminho: ... (102.01)") no formato único. */
function restricaoDoAviso(dado, aviso) {
	const texto = semHtml(aviso);
	const [motivo, caminho] = texto.split(/\s*Solicite[^:]*:\s*/);
	const codigos = texto.match(/\b\d{3,4}\.\d{2}\b/g);
	return { dado, motivo, ...(codigos ? { permissao: [...new Set(codigos)].join(' ou ') } : {}), ...(caminho ? { como_liberar: `Peça a um supervisor a liberação em ${caminho}.` } : {}) };
}

module.exports = { CAMINHOS, FILIAIS, COLABORADOR, falta, comoLiberar, restricaoDoAviso };
