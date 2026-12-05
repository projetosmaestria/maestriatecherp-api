/*
 * Colunas da carteira do Dashboard da Gestão de Vendas (tela "gestao_vendas_carteira" em
 * controllers/geral/grid_preferencia.js). A listagem (dashboard.js, carteira) devolve sempre todos estes campos; a
 * escolha do usuário só muda o que a grid mostra e o que vai para a planilha. `ordem` = campo de ordenação da
 * listagem (r.ORDENS de dashboard_regras.js). O filtro avançado da carteira é o de clientes (tela "clientes").
 * "Perde a carteira em": dias que faltam para a troca automática de vendedor (só os clientes que trocam em até 15 dias).
 * Total comprado sem a 394.04 volta vazio e a tela mostra o cadeado (a coluna continua disponível).
 */

const COLUNAS = {
	cliente: { rotulo: 'Cliente', tipo: 'cliente', fixa: true, dado: 'nome', ordem: 'cliente' },
	cidade: { rotulo: 'Cidade/UF', tipo: 'cidade', padrao: true, dado: 'cidade', ordem: 'cidade' },
	telefone: { rotulo: 'Telefone/WhatsApp', tipo: 'telefone', padrao: true, dado: 'celular', ordem: false },
	email: { rotulo: 'E-mail', tipo: 'texto', dado: 'email', ordem: false },
	contato: { rotulo: 'Contato comprador', tipo: 'contato', padrao: true, dado: 'contato', ordem: false },
	ultimo_contato: { rotulo: 'Último contato', tipo: 'dias', padrao: true, dado: 'ultimo_contato', ordem: 'ultimo_contato' },
	retorno: { rotulo: 'Retorno agendado', tipo: 'data_hora', padrao: true, dado: 'retorno', ordem: 'retorno' },
	ultima_compra: { rotulo: 'Última compra', tipo: 'dias', padrao: true, dado: 'ultima_compra', ordem: 'ultima_compra' },
	total_comprado: { rotulo: 'Total comprado', tipo: 'moeda', padrao: true, dado: 'total_comprado', ordem: false },
	notas: { rotulo: 'Notas', tipo: 'numero', padrao: true, dado: 'notas', ordem: false },
	dias_vendedor: { rotulo: 'Dias com o vendedor', tipo: 'numero', dado: 'dias_vendedor', ordem: 'dias_vendedor' },
	rede: { rotulo: 'Rede/grupo', tipo: 'texto', dado: 'rede_nome', ordem: false },
	pendentes: { rotulo: 'Títulos vencidos', tipo: 'numero', dado: 'pendentes', ordem: false },
	recadastro: { rotulo: 'Recadastro', tipo: 'dias', dado: 'recadastro', ordem: 'recadastro' },
	perde_em: { rotulo: 'Perde a carteira em', tipo: 'perde', padrao: true, dado: 'perde_em', ordem: false },
};

const colunas = () => COLUNAS;
const permitido = async () => () => true;

module.exports = { COLUNAS, colunas, permitido };
