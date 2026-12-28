/*
 * Valores fixos das telas da Gestão de Vendas (SAX desktop: pasta GESTAOVENDAS e _Shared/forms_consulta/
 * u_consultaConfiguracaoModelosEmail.pas): Catálogos, Frotas, Catálogos - Lotes, Configuração de Email e Enviar Email
 * Personalizado, Relatório Contatos Efetuados e Dashboard.
 */

/** Permissões do desktop (grupos 479, 480, 481, 484 e 477). */
const PERMISSOES = {
	catalogos: { acessar: '479.01', novo: '479.02', alterar: '479.03', excluir: '479.04', relatorio: '479.05' },
	lotes: { acessar: '480.01', novo: '480.02', alterar: '480.03', excluir: '480.04', relatorio: '480.05', etiquetas: '480.06', todos: '480.07' },
	frotas: { acessar: '481.01', novo: '481.02', alterar: '481.03', excluir: '481.04', relatorio: '481.05' },
	modelos: { acessar: '484.01', novo: '484.02', alterar: '484.03', excluir: '484.04' },
	email: { acessar: '477.03' },
	// 482.05 = Relatórios; 482.09 = ver os contatos dos clientes de outros vendedores
	contatos: { acessar: '482.05', outros_vendedores: '482.09' },
	// Dashboard: 483.01 = acessar; 478.01 = escolher outro vendedor; 017.83 = vendedores de outros departamentos;
	// 394.04 = valores do faturamento do vendedor e total comprado (Dashboard de Vendas > Visualizar valores financeiros)
	// Ações (etapa 2): 482.01/.02/.04 = consultar, incluir e excluir contatos efetuados; 482.09/.10 = ver e lançar nos
	// clientes de outros vendedores (482.10 também para o retorno de cliente de outro vendedor); 479.09 = telefone/e-mail;
	// 001.10/.19/.20 = consultar, inserir e excluir observações do cliente (cadastro de clientes)
	dashboard: {
		acessar: '483.01', vendedores: '478.01', outros_departamentos: '017.83', valores: '394.04',
		contatos: '482.01', contatos_novo: '482.02', contatos_excluir: '482.04', contatos_outros_ver: '482.09', contatos_outros: '482.10', telefone_email: '479.09',
		observacoes: '001.10', observacoes_novo: '001.19', observacoes_excluir: '001.20',
	},
};
const NOMES_PERMISSOES = {
	'479.01': 'Consultar', '479.02': 'Novo', '479.03': 'Alterar', '479.04': 'Excluir', '479.05': 'Relatórios',
	'480.01': 'Consultar', '480.02': 'Novo', '480.03': 'Alterar', '480.04': 'Excluir', '480.05': 'Relatórios', '480.06': 'Imprimir Etiquetas',
	'480.07': 'Visualizar Catálogos de Outros Vendedores',
	'481.01': 'Consultar', '481.02': 'Novo', '481.03': 'Alterar', '481.04': 'Excluir', '481.05': 'Relatórios',
	'484.01': 'Consultar', '484.02': 'Novo', '484.03': 'Alterar', '484.04': 'Excluir',
	'477.03': 'Enviar Email Personalizado',
	'482.01': 'Consultar', '482.02': 'Novo', '482.04': 'Excluir',
	'482.05': 'Relatórios', '482.09': 'Visualizar Contatos do Cliente de Outros Vendedores', '482.10': 'Alterar/Efetuar Contatos do Cliente de Outros Vendedores',
	'479.09': 'Altera email do cliente',
	'001.10': 'Consultar observações', '001.19': 'Inserir observações', '001.20': 'Excluir observações',
	'483.01': 'Consultar', '478.01': 'Consultar', '017.83': 'Ver Contratos/Orçamentos/O.S. de todos vendedores/tecnicos e Departametos',
	'394.04': 'Visualizar valores financeiros',
};
const CAMINHOS = {
	catalogos: '479 - GESTAO VENDAS: Catalogos', lotes: '480 - GESTAO VENDAS: Catalogos - Lotes', frotas: '481 - GESTAO VENDAS: Frotas',
	modelos: '484 - GESTAO VENDAS: Configuração Modelo Email', email: '477 - GESTAO VENDAS: Clientes',
	contatos: '482 - GESTAO VENDAS: Contatos efetuados',
	dashboard: '483 - Dashboard de Gestão Vendas', clientes: 'Cadastros &gt; Clientes &gt; 001 - Cadastro',
};

/** Canal do contato (cad_clie_auditoria.STATUS; o radio "Canal Utilizado" do desktop). Os demais STATUS são automáticos. */
const CANAIS = { TELEFONE: 'Telefone', WHATSAPP: 'WhatsApp', SKYPE: 'Skype', EMAIL: 'E-mail', OUTRO: 'Outro' };

/** Agrupar (cmbAgrupar do desktop: 0 nenhum, 1 data, 2 vendedor, 3 cliente). */
const AGRUPAMENTOS_CONTATOS = { nenhum: 'Não agrupar', data: 'Data', vendedor: 'Vendedor', cliente: 'Cliente' };

/** Destinatário do modelo de e-mail (configuracao_modelo_email.TIPO_DESTINATARIO) e formato (FORMATO). */
const DESTINATARIOS = { C: 'Clientes', F: 'Fornecedores' };
const FORMATOS = { M: 'Texto', H: 'HTML' };

/** Endereço das etiquetas (o radio "Endereço" do desktop): principal, cobrança (_C) ou entrega (_E). */
const ENDERECOS = { P: 'Principal', C: 'Cobrança', E: 'Entrega' };

const LIMITES = { contatosDias: 366, contatosRelatorio: 5000, descricao: 100, exportacao: 20000, etiquetas: 3000, copias: 100, anexos: 5, anexosBytes: 10 * 1024 * 1024, assunto: 200, mensagem: 100000 };

module.exports = { PERMISSOES, NOMES_PERMISSOES, CAMINHOS, CANAIS, AGRUPAMENTOS_CONTATOS, DESTINATARIOS, FORMATOS, ENDERECOS, LIMITES };
