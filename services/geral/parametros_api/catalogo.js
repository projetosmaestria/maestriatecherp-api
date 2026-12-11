/*
 * O que a tela Parâmetros da API configura (SAX desktop: _Shared/api/uFrmParametrosAPISAX.pas): as situações de pedido,
 * a identificação de produto, as opções da fila e o faturamento de pedido de compra. Os recursos com as permissões
 * GET/POST/PUT/DELETE e as listas de empresas, marcas, fornecedores, setores e centros de custo continuam no banco só
 * para a API do desktop (api-sax): na API do SAX Web valem as permissões e restrições do usuário (do login ou, nos
 * tokens de integração, do colaborador de integração). RECURSOS/METODOS servem à conversão em token de integração
 * (utils/token_api_rotas.js EQUIVALENCIA).
 */

const METODOS = ['GET', 'POST', 'PUT', 'DELETE'];

/** Recursos da API (prefixo das colunas <PREFIXO>_GET/_POST/_PUT/_DELETE), agrupados como na tela web. */
const RECURSOS = [
	['Produtos', [
		['PRODUTO', 'Produto'], ['CATEGORIA', 'Categoria'], ['GRUPO', 'Grupo'], ['SUBGRUPO', 'Subgrupo'], ['MARCAS', 'Marcas'],
		['REFERENCIAS', 'Referências'], ['GRADE', 'Grade'], ['CARACTERISTICA_GRADE', 'Características de grade'], ['FOTO', 'Foto'],
		['PRECO', 'Preço'], ['TABELA_PRECO', 'Tabela de preço'], ['ESTOQUE', 'Estoque'], ['ACERTO_ESTOQUE', 'Acerto de estoque'],
		['SOLICITACAO_ALTERA_CUSTO', 'Solicitação de alteração do último custo'], ['NCM', 'NCM'], ['IMPOSTOS', 'Impostos'], ['PADRONIZADO', 'Padronizado'],
	]],
	['Pedidos e notas', [
		['PEDIDO', 'Pedido'], ['PEDIDO_COMPRA', 'Pedido de compra'], ['TIPO_PEDIDO', 'Tipo de pedido'], ['STATUS', 'Status'],
		['FORMA_PAGAMENTO', 'Forma de pagamento'], ['NOTA_FISCAL', 'Nota fiscal'], ['RASTREIO_NOTA_FISCAL', 'Rastreio de nota fiscal'], ['FILA', 'Fila'],
	]],
	['Cadastros e financeiro', [
		['CLIENTE', 'Cliente'], ['FORNECEDOR', 'Fornecedor'], ['EMPRESA', 'Empresa'], ['USUARIO', 'Usuário'],
		['CONTA_RECEBER', 'Conta a receber'], ['CONTA_PAGAR', 'Conta a pagar'],
	]],
	['Educação', [['CURSO', 'Curso'], ['DISCIPLINA', 'Disciplina'], ['TURMA', 'Turma']]],
].map(([grupo, itens]) => ({ grupo, recursos: itens.map(([prefixo, rotulo]) => ({ prefixo, rotulo })) }));

const PREFIXOS = RECURSOS.flatMap((g) => g.recursos.map((r) => r.prefixo));

/** Todas as colunas de permissão (136). */
const COLUNAS_PERMISSAO = PREFIXOS.flatMap((p) => METODOS.map((m) => `${p}_${m}`));

/** Situações de pedido (gravadas como "EA","AI" em SITUACOES_PEDIDO_COMPRA/VENDA). */
const SITUACOES = [
	['EA', 'Em aberto'], ['AP', 'Aprovado parcial'], ['AI', 'Aprovado integral'], ['FP', 'Faturado parcial'],
	['FI', 'Faturado integral'], ['BM', 'Baixa manual'], ['RE', 'Reprovado'], ['CA', 'Cancelado'],
].map(([codigo, nome]) => ({ codigo, nome }));

const IDENTIFICACOES = [
	['CODIGO', 'Código'], ['CODIGO_BARRAS', 'Código de barras'], ['IDENTIFICACAO_1', 'Identificação 1'], ['IDENTIFICACAO_2', 'Identificação 2'],
].map(([codigo, nome]) => ({ codigo, nome }));

const PEDIDO_FILA = [
	['IMPORTACAO', 'Pedidos cadastrados pela importação'], ['SAX', 'Pedidos cadastrados pelo MaestriaTech'], ['TODOS', 'Todos os pedidos'],
].map(([codigo, nome]) => ({ codigo, nome }));

const PRODUTO_FILA = [
	['DESTACADO', 'Produtos destacados (site)'], ['NAO_DESTACADO', 'Produtos não destacados (site)'], ['TODOS', 'Todos os produtos'],
].map(([codigo, nome]) => ({ codigo, nome }));

/*
 * Listas de liberação: tabela filha, coluna do código e de onde vem o nome. "todos" é a coluna S/N do registro
 * principal que libera tudo (a lista só vale com ela desmarcada). banco: principal ou publico.
 */
const LISTAS = {
	empresas: { tabela: 'parametro_api_sax_empresas', coluna: 'EMPRESA_ID', todos: 'PERMITIR_TODAS_EMPRESAS', rotulo: 'Empresas',
		banco: 'principal', origem: 'empresas', codigo: 'FILIAL', nome: "COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NULLIF(TRIM(NOME_REDUZ), ''), TRIM(RAZAO_SOCIAL))" },
	marcas: { tabela: 'parametro_api_sax_marca', coluna: 'MARCA_ID', todos: 'PERMITIR_TODAS_MARCAS', rotulo: 'Marcas',
		banco: 'publico', origem: 'cad_pmar', codigo: 'CODIGO', nome: 'TRIM(DESCRICAO)' },
	fornecedores: { tabela: 'parametro_api_sax_fornecedor', coluna: 'FORNECEDOR_ID', todos: 'PERMITIR_TODOS_FORNECEDORES', rotulo: 'Fornecedores',
		banco: 'publico', origem: 'cad_forn', codigo: 'CODIGO', nome: "COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL))" },
	setores: { tabela: 'parametro_api_sax_setor_estoque', coluna: 'SETOR_ESTOQUE_ID', todos: 'PERMITIR_TODOS_SETORES', rotulo: 'Setores de estoque',
		banco: 'principal', origem: 'setores', codigo: 'CODIGO', nome: 'TRIM(NOME)' },
	centros_custo: { tabela: 'parametro_api_sax_centro_custo', coluna: 'CENTRO_CUSTO_ID', todos: 'PERMITIR_TODOS_CENTROS_CUSTO', rotulo: 'Centros de custo',
		banco: 'principal', origem: 'centro_custo', codigo: 'CODIGO', nome: 'TRIM(NOME)' },
	setores_fila: { tabela: 'parametro_api_sax_setor_estoque_fila', coluna: 'SETOR_ESTOQUE_ID', rotulo: 'Setores de estoque da fila',
		banco: 'principal', origem: 'setores', codigo: 'CODIGO', nome: 'TRIM(NOME)' },
	tabelas_preco: { tabela: 'parametro_api_sax_tabela_preco', coluna: 'TABELA_PRECO_ID', rotulo: 'Tabelas de preço da fila',
		banco: 'publico', origem: 'tab_precos', codigo: 'CODIGO', nome: 'TRIM(DESCRICAO)' },
};

/** Tabelas filhas apagadas junto com o parâmetro (inclui a antiga parametro_api_sax_setor, que o desktop não limpava). */
const TABELAS_FILHAS = [...Object.values(LISTAS).map((l) => l.tabela), 'parametro_api_sax_pedido_compra', 'parametro_api_sax_setor'];

/** Listas que a tela ainda grava (configuração da fila); as demais ficam como estão no banco. */
const LISTAS_EDITAVEIS = ['setores_fila', 'tabelas_preco'];

const LIMITES = { descricao: 100, usuario: 100, senha: 100, token: 51, itens: 2000, limite_minuto: 10000, limite_padrao: 120, ips: 1000, dias_direto: 90 };

module.exports = {
	METODOS, RECURSOS, PREFIXOS, COLUNAS_PERMISSAO, SITUACOES, IDENTIFICACOES, PEDIDO_FILA, PRODUTO_FILA, LISTAS, LISTAS_EDITAVEIS, TABELAS_FILHAS, LIMITES,
};
