/*
 * Valores fixos da Agenda (SAX desktop: CRM/untAgenda.pas, TfrmAgenda, e o cadastro de compromisso
 * CRM/forms_cadastro/u_cadastrocompromisso.pas, TFRM_CadastroCompromisso).
 */

/** Permissões do desktop (578 - Agenda - Vendas > Utilitários). */
const PERMISSOES = {
	consultar: '578.01',
	novo: '578.02',
	alterar: '578.03',
	excluir: '578.04',
	outros: '578.05',
	link: '578.06',
};
const NOMES_PERMISSOES = {
	'578.01': 'Consultar', '578.02': 'Novo', '578.03': 'Alterar', '578.04': 'Excluir', '578.05': 'Ver Agenda de outros colaboradores', '578.06': 'Link de agendamento',
};

/** "Relativo a" do compromisso (cbRelativo do desktop): o valor gravado em agenda.RELATIVO. */
const RELATIVOS = { CAMPANHA: 'Campanha', OPORTUNIDADE: 'Oportunidade', PRODUTO: 'Produto' };

/** agenda.options = 4 marca o compromisso com lembrete (GravarRegistroChamada). */
const OPCAO_LEMBRETE = 4;

/** Cor padrão do desktop quando nenhuma é escolhida (clWhite). */
const COR_PADRAO = '#ffffff';

/** Tamanhos das colunas (agenda.ASSUNTO e LOCAL são varchar(100)). */
const TAMANHOS = { assunto: 100, local: 100, descricao: 20000, lembrete: 2000 };

/** Maior período que o calendário pede de uma vez (a visão de mês pede ~6 semanas). */
const DIAS_MAXIMOS = 92;

module.exports = { PERMISSOES, NOMES_PERMISSOES, RELATIVOS, OPCAO_LEMBRETE, COR_PADRAO, TAMANHOS, DIAS_MAXIMOS };
