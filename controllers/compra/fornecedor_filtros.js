const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const modulos = require('../../utils/modulos_cliente');

/*
 * Filtro avançado e colunas da grid da listagem de Cadastros > Fornecedores (services/compras/fornecedor.js).
 * A listagem usa o Sequelize sobre cad_forn (apelido "cad_forn"); as expressões citam as colunas da tabela e as
 * subconsultas usam cad_forn.CODIGO. Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const P = () => bancoEmpresa.prefixo();
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });

const ATIVIDADES = {
	D: 'Distribuidora', I: 'Indústria', R: 'Revendedora', P: 'Prestadora de serviços', O: 'O.N.G.',
	M: 'Órgão público municipal', E: 'Órgão público estadual', F: 'Órgão público federal', U: 'Outro',
};
const REGIMES = { N: 'Normal', S: 'Simples Nacional', SE: 'Simples (excesso de sublimite)' };
const PESSOAS = { J: 'Jurídica', F: 'Física' };
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];

const casos = (coluna, mapa) => `CASE ${coluna} ${Object.entries(mapa).map(([v, t]) => `WHEN '${v}' THEN '${t}'`).join(' ')} ELSE NULL END`;
const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
const textoSql = (coluna) => `NULLIF(TRIM(${coluna}), '')`;

// Movimento com o fornecedor (pedidos de compra e contas a pagar), pelo código da linha
const ULTIMO_PEDIDO = () => `(SELECT MAX(c.DATA_CADASTRO) FROM ${P()}_principal.cad_comp c WHERE c.FORNECEDOR = cad_forn.CODIGO)`;
const PEDIDOS = () => `(SELECT COUNT(*) FROM ${P()}_principal.cad_comp c WHERE c.FORNECEDOR = cad_forn.CODIGO)`;
const A_PAGAR = () => `(SELECT COALESCE(SUM(cp.VALOR), 0) FROM ${FIN()}.ct_pagar cp
	WHERE cp.FORNECEDOR = cad_forn.CODIGO AND (cp.DATA_PGTO IS NULL OR cp.DATA_PGTO <= '1900-01-01') AND IFNULL(cp.AGRUP_DESTINO, 0) = 0)`;
// Dados para pagamento (como a remessa de pagamento decide: chave PIX; senão banco e conta; senão sem dados)
const preenchido = (coluna) => `REPLACE(REPLACE(REPLACE(TRIM(IFNULL(${coluna}, '')), '-', ''), '.', ''), ' ', '') <> ''`;
const FORMA_PAGAMENTO = `CASE WHEN ${preenchido('CHAVE_PIX')} THEN 'PIX' WHEN ${preenchido('BANCO')} AND ${preenchido('CONTA')} THEN 'CONTA' ELSE 'SEM' END`;
const FORMAS_PAGAMENTO = { PIX: 'Chave PIX', CONTA: 'Conta bancária', SEM: 'Sem dados para pagamento' };
// Avaliação de fornecedores: classe e IQF do mês mais recente calculado (só aparecem com a avaliação ligada)
const ULTIMA_AVALIACAO = (campo) => `(SELECT ${campo} FROM ${P()}_principal.fornecedor_avaliacao_periodo av WHERE av.FORNECEDOR = cad_forn.CODIGO AND av.CATEGORIA_ID = 0 ORDER BY av.PERIODO DESC LIMIT 1)`;
const CLASSE_AVALIACAO = () => `COALESCE(NULLIF(${ULTIMA_AVALIACAO("IF(av.SITUACAO = 'O' AND IFNULL(av.CLASSE, '') = '', 'O', av.CLASSE)")}, ''), 'SEM')`;
const CLASSES = { A: 'A - Preferencial', B: 'B - Aprovado', C: 'C - Aprovado com restrição', D: 'D - Bloqueado ou em reavaliação', O: 'Em observação', SEM: 'Sem avaliação' };
const nomeEm = (tabela, coluna, banco = 'publico') => `(SELECT TRIM(x.NOME) FROM ${P()}_${banco}.${tabela} x WHERE x.CODIGO = ${coluna} AND ${coluna} > 0)`;

/** Campos do filtro avançado. */
function campos() {
	return {
		// Identificação
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'cad_forn.CODIGO' },
		razao_social: { rotulo: 'Razão social', grupo: 'Identificação', tipo: 'texto', sql: 'RAZAO_SOCIAL' },
		nome_fantasia: { rotulo: 'Nome fantasia', grupo: 'Identificação', tipo: 'texto', sql: 'NOME_FANTASIA' },
		fis_jur: { rotulo: 'Pessoa', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'FIS_JUR' },
		cnpj: { rotulo: 'CNPJ/CPF', grupo: 'Identificação', tipo: 'texto', normalizar: 'documento', sql: "REPLACE(REPLACE(REPLACE(CNPJ, '.', ''), '/', ''), '-', '')" },
		inscricao: { rotulo: 'Inscrição estadual', grupo: 'Identificação', tipo: 'texto', sql: 'INSCRICAO' },
		ativ_empr: { rotulo: 'Atividade', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'ATIV_EMPR' },
		ativo: { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: 'ATIVO' },

		// Fiscal
		regime_tribut: { rotulo: 'Regime tributário', grupo: 'Fiscal', tipo: 'lista', valorTexto: true, sql: 'REGIME_TRIBUT' },
		contrib: { rotulo: 'Contribuinte de ICMS', grupo: 'Fiscal', tipo: 'sn', sql: 'CONTRIB' },
		cnae: { rotulo: 'Atividade (CNAE)', grupo: 'Fiscal', tipo: 'lista', sql: 'ATIVIDADE', semValor: '(ATIVIDADE = 0)', busca: { endpoint: '/atividade/', titulo: 'Selecionar atividade (CNAE)' } },

		// Contato e endereço
		telefone: { rotulo: 'Telefone', grupo: 'Contato e endereço', tipo: 'texto', normalizar: 'digitos', sql: "REPLACE(REPLACE(REPLACE(REPLACE(TELEFONE, '(', ''), ')', ''), '-', ''), ' ', '')" },
		celular: { rotulo: 'Celular', grupo: 'Contato e endereço', tipo: 'texto', normalizar: 'digitos', sql: "REPLACE(REPLACE(REPLACE(REPLACE(CELULAR, '(', ''), ')', ''), '-', ''), ' ', '')" },
		email: { rotulo: 'E-mail', grupo: 'Contato e endereço', tipo: 'texto', sql: 'EMAIL' },
		cidade: { rotulo: 'Cidade', grupo: 'Contato e endereço', tipo: 'texto', sql: 'CIDADE' },
		estado: { rotulo: 'UF', grupo: 'Contato e endereço', tipo: 'lista', valorTexto: true, sql: 'ESTADO' },
		bairro: { rotulo: 'Bairro', grupo: 'Contato e endereço', tipo: 'texto', sql: 'BAIRRO' },
		cep: { rotulo: 'CEP', grupo: 'Contato e endereço', tipo: 'texto', normalizar: 'digitos', sql: "REPLACE(CEP, '-', '')" },

		// Contatos (for_cont) e cliente ligado (cópia fornecedor ↔ cliente)
		tem_contatos: { rotulo: 'Tem contatos', grupo: 'Contatos', tipo: 'sn', sql: "IF(EXISTS (SELECT 1 FROM for_cont ct WHERE ct.FORNECEDOR = cad_forn.CODIGO), 'S', 'N')" },
		contato_nome: { rotulo: 'Nome do contato', grupo: 'Contatos', tipo: 'texto', sql: "(SELECT GROUP_CONCAT(TRIM(ct.NOME) SEPARATOR ' | ') FROM for_cont ct WHERE ct.FORNECEDOR = cad_forn.CODIGO)" },
		contato_setor: { rotulo: 'Setor do contato', grupo: 'Contatos', tipo: 'texto', sql: "(SELECT GROUP_CONCAT(TRIM(ct.SETOR) SEPARATOR ' | ') FROM for_cont ct WHERE ct.FORNECEDOR = cad_forn.CODIGO)" },
		contato_email: { rotulo: 'E-mail do contato', grupo: 'Contatos', tipo: 'texto', sql: "(SELECT GROUP_CONCAT(TRIM(ct.EMAIL) SEPARATOR ' | ') FROM for_cont ct WHERE ct.FORNECEDOR = cad_forn.CODIGO)" },
		cliente_ligado: { rotulo: 'Tem cliente ligado', grupo: 'Contatos', tipo: 'sn', sql: "IF(COALESCE(cad_forn.CLIENTE_COPIA_ID, 0) > 0 OR EXISTS (SELECT 1 FROM cad_clie cc WHERE cc.FORNECEDOR_COPIA_ID = cad_forn.CODIGO), 'S', 'N')" },

		// Vínculos (o desktop grava 0 para "sem vínculo")
		transportadora: { rotulo: 'Transportadora', grupo: 'Vínculos', tipo: 'lista', sql: 'TRANSPORTADORA', semValor: '(TRANSPORTADORA = 0)', busca: { endpoint: '/fornecedor/', titulo: 'Selecionar transportadora' } },
		rede_grupo: { rotulo: 'Rede/grupo', grupo: 'Vínculos', tipo: 'lista', sql: 'REDE_GRUPO', semValor: '(REDE_GRUPO = 0)' },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Vínculos', tipo: 'lista', sql: 'DEPART', semValor: '(DEPART = 0)' },
		plano_financeiro: { rotulo: 'Plano financeiro', grupo: 'Vínculos', tipo: 'lista', sql: 'CENTRO_CUSTO', semValor: '(CENTRO_CUSTO = 0)' },

		// Integração (só com a integração ligada em alguma empresa liberada)
		datafrete_id: { datafrete: true, rotulo: 'Código no Datafrete', grupo: 'Integração', tipo: 'numero', sql: 'NULLIF(cad_forn.DATAFRETE_ID, 0)', ajuda: 'Código da transportadora na Datafrete (cotação de frete). Vazio: fornecedor não ligado à Datafrete.' },

		// Pagamento
		chave_pix: { rotulo: 'Chave PIX', grupo: 'Pagamento', tipo: 'texto', sql: 'CHAVE_PIX' },
		banco: { rotulo: 'Banco', grupo: 'Pagamento', tipo: 'texto', sql: 'BANCO' },
		agencia: { rotulo: 'Agência', grupo: 'Pagamento', tipo: 'texto', sql: 'AGENCIA' },
		conta: { rotulo: 'Conta', grupo: 'Pagamento', tipo: 'texto', sql: 'CONTA' },
		dados_pagamento: { rotulo: 'Tem dados para pagamento (PIX ou conta)', grupo: 'Pagamento', tipo: 'sn', sql: `IF(${FORMA_PAGAMENTO} = 'SEM', 'N', 'S')` },
		forma_pagamento: { rotulo: 'Forma de pagamento pelos dados', grupo: 'Pagamento', tipo: 'lista', valorTexto: true, sql: FORMA_PAGAMENTO },

		// Movimento
		pedidos_compra: { rotulo: 'Pedidos de compra (quantidade)', grupo: 'Movimento', tipo: 'numero', get sql() { return PEDIDOS(); } },
		ultimo_pedido: { rotulo: 'Último pedido de compra', grupo: 'Movimento', tipo: 'data', get sql() { return ULTIMO_PEDIDO(); } },
		a_pagar: { rotulo: 'Contas a pagar em aberto', grupo: 'Movimento', tipo: 'numero', unidade: 'R$', get sql() { return A_PAGAR(); } },

		// Avaliação de fornecedores (com o parâmetro ligado)
		avaliacao_classe: { rotulo: 'Classe da avaliação', grupo: 'Avaliação', tipo: 'lista', valorTexto: true, avaliacao: true, get sql() { return CLASSE_AVALIACAO(); } },
		avaliacao_iqf: { rotulo: 'IQF (nota da avaliação)', grupo: 'Avaliação', tipo: 'numero', avaliacao: true, get sql() { return ULTIMA_AVALIACAO('av.IQF'); } },

		// Shopping (só com o módulo liberado): proprietário com os imóveis agrupados no faturamento da chamada de capital
		agrup_chamadacap: { rotulo: 'Agrupa os imóveis na chamada de capital', grupo: 'Shopping', tipo: 'sn', shopping: true, sql: 'AGRUP_CHAMADACAP' },

		// Datas e observações
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas e observações', tipo: 'data', sql: 'DATA_CADASTRO' },
		observacoes: { rotulo: 'Observações', grupo: 'Datas e observações', tipo: 'texto', sql: "CONCAT_WS(' ', OBSERVACOES, OBSERVACOES2)" },
	};
}

/*
 * Colunas da grid: as padrão são as da listagem original. `dado` = atributo que a listagem já devolve; `sql` =
 * expressão acrescentada só quando escolhida (devolvida como col_<chave>). Tipos próprios da tela (desenhados no
 * front): fornecedor, cidade, telefone, atividade e situacao.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		fornecedor: { rotulo: 'Fornecedor', grupo: 'Identificação', tipo: 'fornecedor', fixa: true, padrao: true, dado: 'nome_fantasia', ordem: 'nome_exibicao' },
		cnpj: { rotulo: 'CNPJ / CPF', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'cnpj', ordem: 'cnpj' },
		cidade: { rotulo: 'Cidade', grupo: 'Contato e endereço', tipo: 'cidade', padrao: true, dado: 'cidade', ordem: 'cidade' },
		telefone: { rotulo: 'Telefone', grupo: 'Contato e endereço', tipo: 'telefone', padrao: true, dado: 'telefone', ordem: 'telefone' },
		ativ_empr: { rotulo: 'Atividade', grupo: 'Identificação', tipo: 'atividade', padrao: true, dado: 'ativ_empr', ordem: 'ativ_empr' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },

		razao_social: { rotulo: 'Razão social', grupo: 'Identificação', tipo: 'texto', dado: 'razao_social', ordem: 'razao_social' },
		fis_jur: { rotulo: 'Pessoa', grupo: 'Identificação', tipo: 'texto', sql: casos('FIS_JUR', PESSOAS) },
		inscricao: { rotulo: 'Inscrição estadual', grupo: 'Identificação', tipo: 'texto', dado: 'inscricao', ordem: 'inscricao' },
		regime_tribut: { rotulo: 'Regime tributário', grupo: 'Fiscal', tipo: 'texto', sql: casos('REGIME_TRIBUT', REGIMES) },
		contrib: { rotulo: 'Contribuinte de ICMS', grupo: 'Fiscal', tipo: 'sn', dado: 'contrib', ordem: 'contrib' },
		cnae: { rotulo: 'Atividade (CNAE)', grupo: 'Fiscal', tipo: 'texto', sql: `(SELECT CONCAT_WS(' - ', NULLIF(TRIM(a.CNAE), ''), TRIM(a.NOME)) FROM cad_ativ a WHERE a.CODIGO = cad_forn.ATIVIDADE AND cad_forn.ATIVIDADE > 0)` },
		celular: { rotulo: 'Celular', grupo: 'Contato e endereço', tipo: 'telefone', dado: 'celular', ordem: 'celular' },
		email: { rotulo: 'E-mail', grupo: 'Contato e endereço', tipo: 'texto', dado: 'email', ordem: 'email' },
		endereco: { rotulo: 'Endereço', grupo: 'Contato e endereço', tipo: 'texto', sql: `NULLIF(CONCAT_WS(', ', ${textoSql('ENDERECO')}, ${textoSql('NUMERO')}, ${textoSql('COMPLEMENTO')}), '')` },
		bairro: { rotulo: 'Bairro', grupo: 'Contato e endereço', tipo: 'texto', dado: 'bairro', ordem: 'bairro' },
		cep: { rotulo: 'CEP', grupo: 'Contato e endereço', tipo: 'texto', dado: 'cep', ordem: 'cep' },
		contato: { rotulo: 'Contato principal', grupo: 'Contatos', tipo: 'texto', sql: "(SELECT CONCAT_WS(' · ', NULLIF(TRIM(ct.NOME), ''), NULLIF(TRIM(ct.SETOR), '')) FROM for_cont ct WHERE ct.FORNECEDOR = cad_forn.CODIGO ORDER BY ct.SEQUENCIA, ct.CODIGO LIMIT 1)" },
		contatos_qtd: { rotulo: 'Contatos', grupo: 'Contatos', tipo: 'quantidade', sql: '(SELECT COUNT(*) FROM for_cont ct WHERE ct.FORNECEDOR = cad_forn.CODIGO)' },
		cliente_ligado: { rotulo: 'Cliente ligado', grupo: 'Contatos', tipo: 'texto', sql: "(SELECT CONCAT(cc.CODIGO, ' - ', COALESCE(NULLIF(TRIM(cc.APELIDO), ''), TRIM(cc.NOME))) FROM cad_clie cc WHERE cc.CODIGO = cad_forn.CLIENTE_COPIA_ID OR cc.FORNECEDOR_COPIA_ID = cad_forn.CODIGO ORDER BY cc.CODIGO = cad_forn.CLIENTE_COPIA_ID DESC, cc.CODIGO LIMIT 1)" },
		transportadora: { rotulo: 'Transportadora', grupo: 'Vínculos', tipo: 'texto', sql: `(SELECT COALESCE(NULLIF(TRIM(t.NOME_FANTASIA), ''), TRIM(t.RAZAO_SOCIAL)) FROM cad_forn t WHERE t.CODIGO = cad_forn.TRANSPORTADORA AND cad_forn.TRANSPORTADORA > 0)` },
		rede_grupo: { rotulo: 'Rede/grupo', grupo: 'Vínculos', tipo: 'texto', sql: `(SELECT TRIM(r.NOME) FROM redes_grupos r WHERE r.CODIGO = cad_forn.REDE_GRUPO AND cad_forn.REDE_GRUPO > 0)` },
		get centro_custo() { return { rotulo: 'Centro de custo', grupo: 'Vínculos', tipo: 'texto', sql: nomeEm('centro_custo', 'cad_forn.DEPART', 'principal') }; },
		get plano_financeiro() { return { rotulo: 'Plano financeiro', grupo: 'Vínculos', tipo: 'texto', sql: nomeEm('plano_financeiro', 'cad_forn.CENTRO_CUSTO', 'principal') }; },
		chave_pix: { rotulo: 'Chave PIX', grupo: 'Pagamento', tipo: 'texto', sql: textoSql('CHAVE_PIX') },
		banco: { rotulo: 'Banco', grupo: 'Pagamento', tipo: 'texto', sql: textoSql('BANCO') },
		agencia: { rotulo: 'Agência', grupo: 'Pagamento', tipo: 'texto', sql: textoSql('AGENCIA') },
		conta: { rotulo: 'Conta', grupo: 'Pagamento', tipo: 'texto', sql: textoSql('CONTA') },
		datafrete_id: { datafrete: true, rotulo: 'Código no Datafrete', grupo: 'Integração', tipo: 'numero', sql: 'NULLIF(cad_forn.DATAFRETE_ID, 0)' },
		dados_pagamento: { rotulo: 'Tem dados para pagamento', grupo: 'Pagamento', tipo: 'sn', sql: `IF(${FORMA_PAGAMENTO} = 'SEM', 'N', 'S')` },
		forma_pagamento: { rotulo: 'Forma de pagamento', grupo: 'Pagamento', tipo: 'texto', sql: casos(FORMA_PAGAMENTO, FORMAS_PAGAMENTO) },
		get pedidos_compra() { return { rotulo: 'Pedidos de compra', grupo: 'Movimento', tipo: 'quantidade', sql: PEDIDOS() }; },
		get ultimo_pedido() { return { rotulo: 'Último pedido de compra', grupo: 'Movimento', tipo: 'data', sql: dataSql(ULTIMO_PEDIDO()) }; },
		get a_pagar() { return { rotulo: 'A pagar em aberto', grupo: 'Movimento', tipo: 'moeda', sql: A_PAGAR() }; },
		get avaliacao_classe() { return { rotulo: 'Classe da avaliação', grupo: 'Avaliação', tipo: 'avaliacao', avaliacao: true, sql: CLASSE_AVALIACAO() }; },
		get avaliacao_iqf() { return { rotulo: 'IQF', grupo: 'Avaliação', tipo: 'numero', avaliacao: true, sql: ULTIMA_AVALIACAO('av.IQF') }; },
		agrup_chamadacap: { rotulo: 'Agrupa na chamada de capital', grupo: 'Shopping', tipo: 'sn', shopping: true, sql: 'AGRUP_CHAMADACAP' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas e observações', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		observacoes: { rotulo: 'Observações', grupo: 'Datas e observações', tipo: 'texto', sql: `NULLIF(TRIM(CONCAT_WS(' ', ${textoSql('OBSERVACOES')}, ${textoSql('OBSERVACOES2')})), '')`, ordem: false },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem pedido de compra há mais de 1 ano', definicao: { op: 'E', itens: [{ campo: 'ultimo_pedido', operador: 'mais_de_dias', valor: 365 }] } },
	{ nome: 'Nunca teve pedido de compra', definicao: { op: 'E', itens: [{ campo: 'pedidos_compra', operador: 'igual', valor: 0 }] } },
	{ nome: 'Com contas a pagar em aberto', definicao: { op: 'E', itens: [{ campo: 'a_pagar', operador: 'maior', valor: 0 }] } },
	{ nome: 'Sem e-mail', definicao: { op: 'E', itens: [{ campo: 'email', operador: 'vazio' }] } },
	{ nome: 'Sem chave PIX', definicao: { op: 'E', itens: [{ campo: 'chave_pix', operador: 'vazio' }] } },
	{ nome: 'Sem dados para pagamento (PIX ou conta)', definicao: { op: 'E', itens: [{ campo: 'dados_pagamento', operador: 'nao' }] } },
	{ nome: 'Cadastrados nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_cadastro', operador: 'ultimos_dias', valor: 30 }] } },
];

/**
 * Todos os campos valem para quem consulta a tela (a restrição por tipo de fornecedor é da listagem), menos os da
 * avaliação de fornecedores com o parâmetro desligado e os do Shopping (chamada de capital) sem o módulo liberado.
 */
async function permitido(req) {
	const [par, shopping, datafrete] = await Promise.all([
		require('../../services/compras/avaliacao_fornecedor/config').parametros().catch(() => null),
		modulos.ativo('shopping').catch(() => false),
		require('../../utils/datafrete_campo').permitido(req),
	]);
	const avaliacao = !!(par && par.ativa);
	return (chave, c) => (avaliacao || !(c && c.avaliacao)) && (shopping || !(c && c.shopping)) && datafrete(chave, c);
}

const doMapa = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

/** GET /fornecedor/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const comInativo = (tabela, banco, ativo = "ATIVO = 'N'") => consultar(`SELECT CODIGO valor, IF(${ativo}, CONCAT(TRIM(NOME), ' (inativo)'), TRIM(NOME)) texto
			FROM ${P()}_${banco}.${tabela} WHERE TRIM(NOME) <> '' ORDER BY ${ativo}, NOME`).catch(() => []);
		const [redes, centros, planos] = await Promise.all([
			comInativo('redes_grupos', 'publico'),
			comInativo('centro_custo', 'principal'),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${P()}_principal.plano_financeiro WHERE TRIM(NOME) <> '' ORDER BY NOME`).catch(() => []),
		]);
		const opcoes = {
			fis_jur: doMapa(PESSOAS), ativ_empr: doMapa(ATIVIDADES), regime_tribut: doMapa(REGIMES),
			forma_pagamento: doMapa(FORMAS_PAGAMENTO), avaliacao_classe: doMapa(CLASSES), estado: UFS.map((uf) => ({ valor: uf, texto: uf })), rede_grupo: redes, centro_custo: centros, plano_financeiro: planos,
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de fornecedores:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo };
