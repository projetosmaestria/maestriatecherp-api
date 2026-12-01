const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const filtrosCliente = require('./cliente_filtros');
const auditoria = require('../../utils/auditoria');
const comprasCliente = require('../../utils/compras_cliente');

/*
 * Relatório de clientes (botão Imprimir da consulta de clientes do SAX desktop, _Shared/RelClientes.pas),
 * com os mesmos filtros e tipos de relatório:
 *
 *   GET /cliente/relatorio/opcoes                listas dos filtros (UFs, cidades, atividades, sub-regiões...)
 *   GET /cliente/relatorio?...&somente_total=1   quantidade de clientes
 *   GET /cliente/relatorio?...                   clientes já ordenados (e agrupados) com o que o tipo pede
 *
 * Diferenças intencionais do desktop: "compraram / não compraram a partir de" e "nunca compraram" usam as
 * notas de venda não canceladas (o desktop contava notas canceladas e, em "nunca compraram", só os campos
 * PRIMEIRA_COMPRA/ULTIMA_COMPRA); todos os valores vão escapados para o banco.
 *
 * Permissões: 001.05 (Relatórios); clientes de outros vendedores como na listagem (001.18); produtos
 * comprados exigem 001.11, como em "Mais ações". A "Última compra (cadastro)" segue a 477.01 e, para clientes de
 * outros vendedores, a 477.02 (utils/compras_cliente.js): sem ela volta null com ultima_compra_bloqueada = 'S'.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });
const n = (v) => Number(v) || 0;
const dataValida = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
const dataIso = (v) => {
	if (!v) return null;
	const t = v instanceof Date ? v.toISOString() : String(v);
	return t.slice(0, 10) > '1900-01-01' ? t.slice(0, 10) : null;
};
const codigo = (v) => Number(helper.verificarDecodificarPk(v)) || 0;

const LIMITE = 50000;
const TIPOS = ['simples', 'detalhada', 'ficha', 'contatos'];
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO', 'EX'];
// Contatos registrados no histórico do cliente (Gestão de vendas do desktop)
const STATUS_CONTATO = "('TELEFONE','WHATSAPP','SKYPE','EMAIL','OUTRO')";
// Campos de "Consultas de crédito" da ficha (alguns bancos antigos não têm todos)
const CAMPOS_CREDITO = ['SERASA_ATUALIZADO', 'MONITORADO_ATE', 'PERC_PONTUAL', 'QTDE_PONTUAL', 'MAIOR_ACUMULO', 'DT_MAIOR_ACUMULO',
	'BANCO_EMPREST', 'QTDE_EMPREST', 'EMPREST', 'QTDE_CHEQ_DEVOL_EMPRESA', 'CHEQ_DEVOL_EMPRESA', 'QTDE_CHEQ_DEVOL_OUTROS', 'CHEQ_DEVOL_OUTROS',
	'QTDE_PROTESTOS_EMPRESA', 'PROTESTOS_EMPRESA', 'QTDE_PROTESTOS_OUTROS', 'PROTESTOS_OUTROS', 'QTDE_TITULOS_EMPRESA', 'TITULOS_EMPRESA',
	'QTDE_TITULOS_OUTROS', 'TITULOS_OUTROS', 'HISTORICO'];
const colunasCadastro = bancoEmpresa.porEmpresa(() => ({}));

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Clientes &gt; 001 - Cadastro';
function semPermissao(res, acao, nome, cod) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${nome} (${cod})</small>`,
	});
}

async function permitido(req, cod) {
	return req.supervisor === 'S' || helper.verificarPermissao(cod, req.userId);
}

// Carteira: vendedor sem "clientes de outros vendedores" (001.18) só vê os próprios, como na listagem
async function restricaoCarteira(req) {
	const vendedor = String(req.tipo || '').trim().toUpperCase() === 'V';
	if (!vendedor || req.supervisor === 'S' || await helper.verificarPermissao('001.18', req.userId)) return null;
	return Number(req.userId) || 0;
}

async function colunasCredito() {
	const cache = colunasCadastro();
	if (!cache.credito) {
		const existentes = await consultar(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'cad_clie'`, { banco: `${P()}_publico` });
		const nomes = new Set(existentes.map((e) => e.c));
		cache.credito = CAMPOS_CREDITO.filter((c) => nomes.has(c));
	}
	return cache.credito;
}

// Índices de cad_nf usados nos filtros de compra (só são forçados se existirem no banco da empresa)
async function indicesNotas() {
	const cache = colunasCadastro();
	if (!cache.indicesNotas) {
		const linhas = await consultar(`SELECT DISTINCT INDEX_NAME i FROM information_schema.STATISTICS
			WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'cad_nf' AND INDEX_NAME IN ('CLI_FOR', 'EMISSAO')`, { banco: `${P()}_principal` });
		cache.indicesNotas = new Set(linhas.map((l) => l.i));
	}
	return cache.indicesNotas;
}

/** Monta o WHERE com os filtros do desktop e, opcionalmente, os da listagem (busca, filtros rápidos e filtro avançado). */
async function montarFiltros(req, q) {
	const pri = `${P()}_principal`;
	const w = [];
	const r = {};
	const nomeCampo = q.nome_por === 'fantasia' ? "COALESCE(NULLIF(TRIM(cad_clie.APELIDO), ''), TRIM(cad_clie.NOME))" : 'TRIM(cad_clie.NOME)';
	// Índices forçados: sem eles o MySQL percorre as notas pela transação (86 s na eletran, 760 mil notas; assim, de 1 a 6 s)
	const indices = q.nunca_comprou === '1' || q.compra ? await indicesNotas() : new Set();
	const forcar = (indice) => (indices.has(indice) ? ` FORCE INDEX (${indice})` : '');
	const comprouAlgumaVez = `EXISTS (SELECT 1 FROM ${pri}.cad_nf nf${forcar('CLI_FOR')}
		WHERE nf.CLI_FOR = 'C' AND nf.CODIGO_CLI_FOR = cad_clie.CODIGO AND COALESCE(nf.CANCELADA, 'N') <> 'S'
		AND EXISTS (SELECT 1 FROM ${pri}.transacoes t WHERE t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND t.TIPO = 'V'))`;
	const compradoresDesde = `cad_clie.CODIGO IN (SELECT nf.CODIGO_CLI_FOR FROM ${pri}.cad_nf nf${forcar('EMISSAO')}
		JOIN ${pri}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND t.TIPO = 'V'
		WHERE nf.CLI_FOR = 'C' AND nf.CODIGO_CLI_FOR IS NOT NULL AND COALESCE(nf.CANCELADA, 'N') <> 'S' AND nf.DATA_EMISSAO >= :compra_data)`;
	const intervaloData = (campo, de, ate, nome) => {
		if (dataValida(q[de])) { w.push(`${campo} >= :${nome}_de`); r[`${nome}_de`] = q[de]; }
		if (dataValida(q[ate])) { w.push(`${campo} <= :${nome}_ate`); r[`${nome}_ate`] = q[ate]; }
	};
	const existeNoPeriodo = (tabela, campoCliente, campoData, de, ate, nome, extra = '') => {
		const cond = [];
		if (dataValida(q[de])) { cond.push(`t.${campoData} >= :${nome}_de`); r[`${nome}_de`] = q[de]; }
		if (dataValida(q[ate])) { cond.push(`t.${campoData} <= :${nome}_ate`); r[`${nome}_ate`] = q[ate]; }
		if (cond.length) w.push(`EXISTS (SELECT 1 FROM ${tabela} t WHERE t.${campoCliente} = cad_clie.CODIGO ${extra} AND ${cond.join(' AND ')})`);
	};

	const carteira = await restricaoCarteira(req);
	if (carteira !== null) { w.push('cad_clie.VENDEDOR = :carteira'); r.carteira = carteira; }

	// Geral
	if (UFS.includes(q.uf)) { w.push('cad_clie.ESTADO = :uf'); r.uf = q.uf; }
	if (String(q.cidade || '').trim()) { w.push('TRIM(cad_clie.CIDADE) = :cidade'); r.cidade = String(q.cidade).trim(); }
	if (n(q.codigo_de)) { w.push('cad_clie.CODIGO >= :codigo_de'); r.codigo_de = n(q.codigo_de); }
	if (n(q.codigo_ate)) { w.push('cad_clie.CODIGO <= :codigo_ate'); r.codigo_ate = n(q.codigo_ate); }
	// "Até" compara só o começo do nome: até "Maria" inclui "Maria Silva"
	if (String(q.nome_de || '').trim()) { w.push(`${nomeCampo} >= :nome_de`); r.nome_de = String(q.nome_de).trim(); }
	if (String(q.nome_ate || '').trim()) { w.push(`LEFT(${nomeCampo}, CHAR_LENGTH(:nome_ate)) <= :nome_ate`); r.nome_ate = String(q.nome_ate).trim(); }
	if (codigo(q.vendedor)) { w.push('cad_clie.VENDEDOR = :vendedor'); r.vendedor = codigo(q.vendedor); }
	if (codigo(q.forma_pagamento)) { w.push('EXISTS (SELECT 1 FROM cliente_formas_pagamento cfp WHERE cfp.CLIENTE_ID = cad_clie.CODIGO AND cfp.FORMA_PAGAMENTO_ID = :forma)'); r.forma = codigo(q.forma_pagamento); }
	if (n(q.atividade)) { w.push('EXISTS (SELECT 1 FROM cli_ativ ca WHERE ca.CLIENTE = cad_clie.CODIGO AND ca.ATIVIDADE = :atividade)'); r.atividade = n(q.atividade); }
	if (['F', 'J'].includes(q.pessoa)) { w.push('cad_clie.FIS_JUR = :pessoa'); r.pessoa = q.pessoa; }
	if (['S', 'N'].includes(q.bloqueado)) { w.push(q.bloqueado === 'S' ? "cad_clie.BLOQUEADO = 'S'" : "COALESCE(cad_clie.BLOQUEADO, 'N') <> 'S'"); }
	if (['S', 'N'].includes(q.ativo)) { w.push(q.ativo === 'N' ? "cad_clie.ATIVO = 'N'" : "COALESCE(cad_clie.ATIVO, 'S') <> 'N'"); }
	if (codigo(q.rede_grupo)) { w.push('cad_clie.REDE_GRUPO = :rede'); r.rede = codigo(q.rede_grupo); }
	if (n(q.subregiao)) { w.push('EXISTS (SELECT 1 FROM clientes_subregiao cs WHERE cs.CLIENTE = cad_clie.CODIGO AND cs.SUBREGIAO = :subregiao)'); r.subregiao = n(q.subregiao); }
	intervaloData('cad_clie.DATA_CADASTRO', 'cadastro_de', 'cadastro_ate', 'cadastro');

	// Compras (notas de venda não canceladas)
	if (q.nunca_comprou === '1') {
		w.push(`NOT ${comprouAlgumaVez}`);
	} else if (dataValida(q.compra_data) && ['apos', 'nao_apos'].includes(q.compra)) {
		r.compra_data = q.compra_data;
		w.push(`${q.compra === 'nao_apos' ? 'NOT ' : ''}(${compradoresDesde})`);
	}

	// Gestão de vendas / CRM
	if (q.cliente_contato === '1') w.push("cad_clie.CLIENTE_CONTATO = 'S'");
	if (n(q.midia)) { w.push('cad_clie.MIDIA_CRM_ID = :midia'); r.midia = n(q.midia); }
	if (n(q.campanha)) { w.push('cad_clie.CAMPANHA_CRM_ID = :campanha'); r.campanha = n(q.campanha); }
	if (n(q.evento)) { w.push('cad_clie.EVENTO_CRM_ID = :evento'); r.evento = n(q.evento); }
	intervaloData('cad_clie.DATA_FALECIMENTO', 'falecimento_de', 'falecimento_ate', 'falecimento');
	existeNoPeriodo('cad_clie_auditoria', 'LIG_ID_CLIENTE', 'DATA_REGISTRO', 'contato_de', 'contato_ate', 'contato', `AND t.STATUS IN ${STATUS_CONTATO}`);
	existeNoPeriodo(`${pri}.catalogos_lista_clientes`, 'LIG_ID_CLIENTE', 'DATA_ENVIO', 'catalogo_de', 'catalogo_ate', 'catalogo');
	if (n(q.frota)) { w.push(`EXISTS (SELECT 1 FROM ${pri}.frotas_clientes fc WHERE fc.LIG_ID_CLIENTE = cad_clie.CODIGO AND fc.LIG_ID_FROTA = :frota)`); r.frota = n(q.frota); }

	// Filtros trazidos da listagem de clientes (mesmas regras da grid)
	const texto = String(q.texto || '').trim();
	if (texto) {
		const digitos = texto.replace(/[.\-/\s]/g, '');
		if (/^\d{8,14}$/.test(digitos)) {
			w.push("REPLACE(REPLACE(REPLACE(cad_clie.CPF, '.', ''), '/', ''), '-', '') LIKE :documento"); r.documento = `%${digitos}%`;
		} else {
			texto.replace(/"/g, ' ').split(/\s+/).filter(Boolean).slice(0, 10).forEach((termo, i) => {
				w.push(`(cad_clie.CODIGO = :tc${i} OR cad_clie.NOME LIKE :tt${i} OR cad_clie.APELIDO LIKE :tt${i} OR cad_clie.CPF LIKE :tt${i} OR cad_clie.CIDADE LIKE :tt${i})`);
				r[`tc${i}`] = /^\d+$/.test(termo) ? Number(termo) : -1;
				r[`tt${i}`] = `%${termo}%`;
			});
		}
	}
	if (['F', 'J'].includes(q.tipo)) { w.push('cad_clie.FIS_JUR = :tipo'); r.tipo = q.tipo; }
	if (UFS.includes(q.estado)) { w.push('cad_clie.ESTADO = :estado'); r.estado = q.estado; }
	if (codigo(q.vendedor_id)) { w.push('cad_clie.VENDEDOR = :vendedor_id'); r.vendedor_id = codigo(q.vendedor_id); }
	if (codigo(q.rede_grupo_id)) { w.push('cad_clie.REDE_GRUPO = :rede_grupo_id'); r.rede_grupo_id = codigo(q.rede_grupo_id); }
	if (q.avancado) {
		const compilado = compilar(q.avancado, filtrosCliente.campos(await filtrosCliente.contexto(req)), { permitido: await filtrosCliente.permitido(req) });
		if (compilado.sql) w.push(`(${sqlComValores(compilado, (v) => publico.escape(v))})`);
	}
	return { where: w.length ? `WHERE ${w.join(' AND ')}` : '', r, nomeCampo };
}

/** GET /cliente/relatorio/opcoes */
module.exports.opcoes = async function (req, res) {
	try {
		if (!(await permitido(req, '001.05'))) return semPermissao(res, 'emitir relatórios de clientes', 'Relatórios', '001.05');
		const pri = `${P()}_principal`;
		const lista = (sql) => consultar(sql).catch(() => []);
		const crm = (tabela) => lista(`SELECT id valor, IF(COALESCE(ativo, 1) = 0, CONCAT(TRIM(descricao), ' (inativo)'), TRIM(descricao)) texto
			FROM ${pri}.${tabela} WHERE TRIM(descricao) <> '' ORDER BY COALESCE(ativo, 1) = 0, descricao`);
		const [cidades, vendedores, formas, atividades, redes, subregioes, midias, campanhas, eventos, frotas, tabelas] = await Promise.all([
			lista("SELECT DISTINCT TRIM(CIDADE) cidade, ESTADO uf FROM cad_clie WHERE TRIM(CIDADE) <> '' ORDER BY 1, 2"),
			lista(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(COALESCE(NULLIF(TRIM(APELIDO), ''), TRIM(NOME)), ' (inativo)'), COALESCE(NULLIF(TRIM(APELIDO), ''), TRIM(NOME))) texto
				FROM cad_vend WHERE COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) <> '' ORDER BY ATIVO = 'N', 2`),
			lista("SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(TRIM(DESCRICAO), ' (inativa)'), TRIM(DESCRICAO)) texto FROM cad_fpgt WHERE TRIM(DESCRICAO) <> '' ORDER BY ATIVO = 'N', DESCRICAO"),
			lista("SELECT CODIGO valor, TRIM(NOME) texto FROM cad_ativ WHERE TRIM(NOME) <> '' ORDER BY NOME"),
			lista("SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(TRIM(NOME), ' (inativo)'), TRIM(NOME)) texto FROM redes_grupos WHERE TRIM(NOME) <> '' ORDER BY ATIVO = 'N', NOME"),
			lista("SELECT CODIGO valor, TRIM(NOME) texto FROM subregioes WHERE TRIM(NOME) <> '' ORDER BY NOME"),
			crm('crm_midias'), crm('crm_campanhas'), crm('crm_eventos'),
			lista(`SELECT ID_FROTA valor, IF(ATIVO = 'N', CONCAT(TRIM(DESCRICAO), ' (inativa)'), TRIM(DESCRICAO)) texto FROM ${pri}.frotas WHERE TRIM(DESCRICAO) <> '' ORDER BY ATIVO = 'N', DESCRICAO`),
			lista("SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM tab_precos WHERE ATIVO <> 'N' AND TRIM(DESCRICAO) <> '' ORDER BY DESCRICAO"),
		]);
		res.json({
			ufs: UFS, cidades, vendedores, formas_pagamento: formas, atividades, redes, subregioes, midias, campanhas, eventos, frotas, tabelas_preco: tabelas,
			limite: LIMITE,
		});
	} catch (erro) {
		console.error('Erro nas opções do relatório de clientes:', erro);
		res.status(500).json({ message: 'Não foi possível carregar os filtros do relatório agora.' });
	}
};

/** GET /cliente/relatorio */
module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		if (!(await permitido(req, '001.05'))) return semPermissao(res, 'emitir relatórios de clientes', 'Relatórios', '001.05');
		const tipo = TIPOS.includes(q.tipo_relatorio) ? q.tipo_relatorio : 'simples';
		const produtos = q.incluir_produtos === '1' && tipo === 'simples';
		if (produtos && !(await permitido(req, '001.11'))) return semPermissao(res, 'ver os produtos comprados pelos clientes', 'Produtos comprados por este cliente', '001.11');

		let filtros;
		try {
			filtros = await montarFiltros(req, q);
		} catch (erro) {
			if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
			throw erro;
		}
		const { where, r, nomeCampo } = filtros;
		const [{ total }] = await consultar(`SELECT COUNT(*) total FROM cad_clie ${where}`, r);
		if (q.somente_total === '1') return res.json({ total: n(total) });
		// Mesmo registro do desktop ao imprimir (u_consultaClientes.btnImprimirClick: Cad.Log('4', 'CLIENTES'))
		auditoria.logDesktop(req, '4', 'CLIENTES');
		if (n(total) > LIMITE) return res.status(422).json({ message: `O relatório tem ${n(total).toLocaleString('pt-BR')} clientes; o limite é ${LIMITE.toLocaleString('pt-BR')}. Use mais filtros.` });

		const vendedorNome = "COALESCE(NULLIF(TRIM(v.APELIDO), ''), NULLIF(TRIM(v.NOME), ''), '(sem vendedor)')";
		const ordemNome = q.ordem === 'codigo' ? 'cad_clie.CODIGO' : `${nomeCampo}, cad_clie.CODIGO`;
		const ordem = { cidade: `TRIM(cad_clie.CIDADE), cad_clie.ESTADO, ${ordemNome}`, vendedor: `${vendedorNome}, ${ordemNome}` }[q.agrupar] || ordemNome;
		const credito = tipo === 'ficha' && q.incluir_credito === '1' ? await colunasCredito() : [];
		const extras = tipo === 'ficha'
			? `, cad_clie.ENDERECO_C endereco_c, cad_clie.NUMERO_C numero_c, cad_clie.COMPLEMENTO_C complemento_c, cad_clie.BAIRRO_C bairro_c, cad_clie.CIDADE_C cidade_c, cad_clie.ESTADO_C estado_c, cad_clie.CEP_C cep_c,
				cad_clie.ENDERECO_E endereco_e, cad_clie.NUMERO_E numero_e, cad_clie.COMPLEMENTO_E complemento_e, cad_clie.BAIRRO_E bairro_e, cad_clie.CIDADE_E cidade_e, cad_clie.ESTADO_E estado_e, cad_clie.CEP_E cep_e,
				cad_clie.EMAIL_FISCAL email_fiscal, cad_clie.SITE site, cad_clie.DATA_NASC data_nasc, CAST(cad_clie.OBSERVACOES AS CHAR) observacoes, cad_clie.CREDITO credito,
				(SELECT TRIM(f.DESCRICAO) FROM cad_fpgt f WHERE f.CODIGO = (SELECT cfp.FORMA_PAGAMENTO_ID FROM cliente_formas_pagamento cfp WHERE cfp.CLIENTE_ID = cad_clie.CODIGO ORDER BY cfp.SEQUENCIA LIMIT 1)) forma_pagamento
				${credito.map((c) => `, cad_clie.${c} cr_${c.toLowerCase()}`).join('')}`
			: '';
		const clientes = await consultar(`SELECT cad_clie.CODIGO codigo, TRIM(cad_clie.NOME) nome, TRIM(cad_clie.APELIDO) apelido, cad_clie.FIS_JUR tipo, cad_clie.CPF doc, cad_clie.RG rg,
				cad_clie.ENDERECO endereco, cad_clie.NUMERO numero, cad_clie.COMPLEMENTO complemento, cad_clie.BAIRRO bairro, TRIM(cad_clie.CIDADE) cidade, cad_clie.ESTADO estado, cad_clie.CEP cep,
				cad_clie.TELEFONE_COM telefone, cad_clie.CELULAR celular, cad_clie.TELEFONE_RES telefone_res, cad_clie.EMAIL email,
				cad_clie.ATIVO ativo, cad_clie.BLOQUEADO bloqueado, cad_clie.DATA_CADASTRO data_cadastro, cad_clie.PRIMEIRA_COMPRA primeira_compra, cad_clie.ULTIMA_COMPRA ultima_compra,
				cad_clie.VENDEDOR vendedor_id, ${vendedorNome} vendedor, TRIM(rg.NOME) rede_grupo,
				(SELECT TRIM(a.NOME) FROM cli_ativ ca JOIN cad_ativ a ON a.CODIGO = ca.ATIVIDADE WHERE ca.CLIENTE = cad_clie.CODIGO ORDER BY ca.SEQUENCIA LIMIT 1) atividade
				${extras}
			FROM cad_clie
			LEFT JOIN cad_vend v ON v.CODIGO = cad_clie.VENDEDOR
			LEFT JOIN redes_grupos rg ON rg.CODIGO = cad_clie.REDE_GRUPO
			${where} ORDER BY ${ordem}`, r);

		const codigos = clientes.map((c) => c.codigo);
		const porCliente = async (sqlDe) => {
			const mapa = new Map();
			for (let i = 0; i < codigos.length; i += 2000) {
				const linhas = await consultar(sqlDe, { codigos: codigos.slice(i, i + 2000), ...r });
				linhas.forEach((l) => { if (!mapa.has(l.cliente)) mapa.set(l.cliente, []); mapa.get(l.cliente).push(l); });
			}
			return mapa;
		};
		const contatos = codigos.length && (tipo === 'contatos' || q.incluir_contatos === '1')
			? await porCliente(`SELECT CLIENTE cliente, TRIM(NOME) nome, TRIM(SETOR) setor, TELEFONE telefone, RAMAL ramal, CELULAR celular, EMAIL email, DATA_NASC data_nasc
				FROM cli_cont WHERE CLIENTE IN (:codigos) AND TRIM(NOME) <> '' ORDER BY CLIENTE, SEQUENCIA, NOME`)
			: new Map();
		const veiculos = codigos.length && tipo === 'ficha'
			? await porCliente(`SELECT CLIENTE cliente, PLACA placa, TRIM(MODELO) modelo, ANO ano FROM cad_veic WHERE CLIENTE IN (:codigos) ORDER BY CLIENTE, PLACA`).catch(() => new Map())
			: new Map();
		let compras = new Map();
		if (produtos && codigos.length) {
			const pri = `${P()}_principal`;
			const periodo = [];
			const rp = {};
			if (dataValida(q.produtos_de)) { periodo.push('nf.DATA_EMISSAO >= :produtos_de'); rp.produtos_de = q.produtos_de; }
			if (dataValida(q.produtos_ate)) { periodo.push('nf.DATA_EMISSAO <= :produtos_ate'); rp.produtos_ate = q.produtos_ate; }
			const tabela = n(q.tabela_preco);
			compras = new Map();
			for (let i = 0; i < codigos.length; i += 2000) {
				const linhas = await consultar(`SELECT nf.CODIGO_CLI_FOR cliente, m.PRODUTO produto, MAX(TRIM(p.DESCRICAO)) descricao, MAX(TRIM(p.NUM_FABRICANTE)) referencia,
						SUM(m.QUANTIDADE) quantidade, AVG(m.VALOR_UNITARIO) unitario, SUM(m.TOTAL - m.VALOR_DESCONTO) total, MAX(nf.DATA_EMISSAO) ultima
						${tabela ? ', (SELECT tp.PRECO FROM prod_tabprecos tp WHERE tp.PRODUTO = m.PRODUTO AND tp.TABELA = :tabela LIMIT 1) preco_tabela' : ''}
					FROM ${pri}.mvto_produtos m
					JOIN ${pri}.cad_nf nf ON nf.CODIGO = m.CHAVE_MVTO
					LEFT JOIN cad_prod p ON p.CODIGO = m.PRODUTO
					WHERE m.TIPO = 'F' AND COALESCE(m.CANCELADA, 'N') = 'N' AND nf.CLI_FOR = 'C' AND nf.CODIGO_CLI_FOR IN (:codigos) AND COALESCE(nf.CANCELADA, 'N') <> 'S'
						AND EXISTS (SELECT 1 FROM ${pri}.transacoes t WHERE t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND t.TIPO = 'V')
						${periodo.length ? 'AND ' + periodo.join(' AND ') : ''}
					GROUP BY nf.CODIGO_CLI_FOR, m.PRODUTO ORDER BY nf.CODIGO_CLI_FOR, descricao`, { codigos: codigos.slice(i, i + 2000), tabela, ...rp });
				linhas.forEach((l) => {
					if (!compras.has(l.cliente)) compras.set(l.cliente, []);
					compras.get(l.cliente).push({ ...l, quantidade: n(l.quantidade), unitario: n(l.unitario), total: n(l.total), ultima: dataIso(l.ultima), preco_tabela: l.preco_tabela === undefined ? undefined : n(l.preco_tabela) });
				});
			}
		}

		const ctxCompras = await comprasCliente.contexto(req);
		const data = clientes.map((c) => {
			const veUltima = comprasCliente.veDataDo(ctxCompras, c.vendedor_id);
			const linha = {
				...c, data_cadastro: dataIso(c.data_cadastro), primeira_compra: dataIso(c.primeira_compra),
				ultima_compra: veUltima ? dataIso(c.ultima_compra) : null, ultima_compra_bloqueada: veUltima ? 'N' : 'S',
				data_nasc: c.data_nasc !== undefined ? dataIso(c.data_nasc) : undefined, credito: c.credito !== undefined ? n(c.credito) : undefined,
			};
			if (credito.length) {
				linha.consulta_credito = {};
				credito.forEach((campo) => {
					const v = c[`cr_${campo.toLowerCase()}`];
					delete linha[`cr_${campo.toLowerCase()}`];
					linha.consulta_credito[campo.toLowerCase()] = /^(SERASA_ATUALIZADO|MONITORADO_ATE|DT_MAIOR_ACUMULO)$/.test(campo) ? dataIso(v) : (campo === 'BANCO_EMPREST' || campo === 'HISTORICO' ? String(v || '').trim() : n(v));
				});
			}
			if (contatos.size || tipo === 'contatos' || q.incluir_contatos === '1') linha.contatos = (contatos.get(c.codigo) || []).map(({ cliente, ...ct }) => ({ ...ct, data_nasc: dataIso(ct.data_nasc) }));
			if (tipo === 'ficha') linha.veiculos = (veiculos.get(c.codigo) || []).map(({ cliente, ...v }) => v);
			if (produtos) linha.produtos = (compras.get(c.codigo) || []).map(({ cliente, ...p }) => p);
			return linha;
		});
		res.json({ total: n(total), tipo, data });
	} catch (erro) {
		console.error('Erro no relatório de clientes:', erro);
		res.status(500).json({ message: 'Não foi possível montar o relatório de clientes agora.' });
	}
};
