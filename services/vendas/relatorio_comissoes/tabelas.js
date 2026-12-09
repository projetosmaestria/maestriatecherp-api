/*
 * Tabelas de domínio do Relatório de comissões (Relatórios gerenciais; SAX desktop VENDAS/RelComiss.pas, TForm_RelComis,
 * permissão 365.01).
 */

// Permissões: 365.01 abre o relatório (como o menu do desktop); as outras limitam o que ele mostra
const PERMISSOES = {
	acessar: '365.01', // Relatório Gerencial > 365 - Relatório de comissões
	outros: '072.02', // ver comissões de outros vendedores (sem ela, só as do próprio usuário)
	baseEfetiva: '072.05', // base de cálculo efetiva (sem ela, a base é o valor da venda/parcela)
	itens: '072.06', // produtos e serviços de cada comissão
	totalDesconto: '072.07', // total com desconto dos itens
};
const NOMES_PERMISSOES = {
	'365.01': 'Acessar', '072.02': 'Alterar vendedor', '072.05': 'Visualizar base efetiva', '072.06': 'Exibir produtos e serviços', '072.07': 'Visualizar total com desconto',
};

// Ordem de impressão (cmbOrdem do desktop): pelo nome ou pelo código do vendedor; dentro dele, cadastro e faturamento
const ORDENS = { nome: 'Nome do vendedor', codigo: 'Código do vendedor' };

// "Exibir base como" (rdgExibirBase): a base efetiva da comissão ou o valor da venda (por faturamento) / da parcela
const BASES = { efetiva: 'Base efetiva', venda: 'Venda/parcela' };

// Nome do cliente (rdgExibirNomeCliente)
const NOMES_CLIENTE = { nome: 'Nome', fantasia: 'Nome fantasia' };

// Períodos que o relatório aceita juntos (o desktop recebia os do Gerenciador): coluna de cada um
const PERIODOS = {
	cadastro: 'Cadastro da comissão', vencimento: 'Vencimento', pagamento: 'Pagamento da comissão', titulo: 'Pagamento do título', liberacao: 'Liberação',
};

const SIM_NAO = { S: 'Sim', N: 'Não' };
const ATACADO_VAREJO = { A: 'Atacado', V: 'Varejo' };

// PDF: o dompdf leva cerca de 100 s com 2.000 linhas e 230 s com 600 linhas detalhadas (medido no Relatório Gerenciador de Faturamento)
const LIMITES = { pagina: 500, relatorio: 2000, relatorio_itens: 600, planilha: 50000, dias: 1100 };

module.exports = { PERMISSOES, NOMES_PERMISSOES, ORDENS, BASES, NOMES_CLIENTE, PERIODOS, SIM_NAO, ATACADO_VAREJO, LIMITES };
