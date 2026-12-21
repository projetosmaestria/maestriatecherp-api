const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const bancoEmpresa = require('../../../utils/banco_empresa');
const regras = require('./regras');
const t = require('./tabelas');
const catalogo = require('./catalogo');

/*
 * Leituras da Pesagem: estrutura do banco (colunas de cad_pesagem e parâmetros variam entre bancos antigos),
 * parâmetros, opções da tela, a lista (ExibirDados do desktop, com os filtros do relatório), o detalhe/ticket, as
 * buscas do cadastro e o veículo pela placa (tara de hoje e pesagem em aberto).
 * ctx: { filiaisEmpresa (condição para e.FILIAL) }.
 */

const semCrase = (banco) => String(banco).replace(/`/g, '');
const DATA = (col) => `IF(${col} IS NULL OR ${col} = '0000-00-00', '', DATE_FORMAT(${col}, '%Y-%m-%d'))`;
const cache = bancoEmpresa.porEmpresa(() => ({ estrutura: null }));

/** Colunas opcionais de cad_pesagem (bancos antigos não têm) e o valor quando faltam. */
const OPCIONAIS = {
	MOTORISTA_ID: '0', MOTORISTA_NOME: "''", CLIENTE_ID: '0', TIPO_PESO_1: "'AUTOMATICO'", TIPO_PESO_2: "'AUTOMATICO'", TRANSPORTADORA_ID: '0',
	VALOR_TIKET: '0', PESO_TARA_DESCONTO: '0', FORNECEDOR_ID: '0',
};

/** Colunas de cad_pesagem e de parametros que o banco tem (uma leitura por banco). */
function estrutura() {
	const c = cache();
	if (!c.estrutura) {
		c.estrutura = Promise.all([
			b.consultar(`SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'cad_pesagem'`, { banco: semCrase(b.PRI()) }),
			b.consultar(`SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'parametros'`, { banco: semCrase(b.PRI()) }),
			b.consultar(`SELECT CHARACTER_MAXIMUM_LENGTH AS l FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'ct_receb' AND COLUMN_NAME = 'DOCUMENTO'`,
				{ banco: semCrase(b.FIN()) }),
		]).then(([pes, par, doc]) => ({
			pesagem: new Set(pes.map((x) => x.c)), parametros: new Set(par.map((x) => x.c)), tamanhoDocumento: Number(doc[0] && doc[0].l) || 20,
		}))
			.catch((e) => { c.estrutura = null; throw e; });
	}
	return c.estrutura;
}

async function exigirTabela() {
	const e = await estrutura();
	if (!e.pesagem.size) throw new ErroBaixa(409, 'A pesagem não existe neste banco de dados. Atualize o banco pelo MaestriaTech desktop antes de usar a tela.');
	return e;
}

/** Coluna de cad_pesagem ou o valor padrão quando o banco não tem. */
const col = (e, nome, alias = 'p') => (e.pesagem.has(nome) || !OPCIONAIS[nome] ? `${alias}.${nome}` : OPCIONAIS[nome]);

/** Parâmetros da pesagem (parametros, uma linha por banco), com padrão para as colunas que faltam. */
async function parametros(tr) {
	const e = await estrutura();
	const quero = ['IP_BALACA_RODOVIARIA', 'PORTA_BALACA_RODOVIARIA', 'MULTIPLAS_ENTRADAS', 'TARA_ENTRADA', 'INFO_PESAGEM_MANUAL', 'TIKET_PESAGEM_GERA_RECEBIMENTO',
		'TIPO_RECEBIMENTO_TIKET_PESAGEM', 'OBRIGATORIO_PLACA', 'OBRIGATORIO_MOTORISTA', 'OBRIGATORIO_PRODUTO', 'OBRIGATORIO_CLIENTE', 'REVISAO_VISIVAL',
		'REVISAO_TEMPERATURA', 'REVISAO_TRACO', 'REVISAO_TRANSPORTADORA'].filter((c) => e.parametros.has(c));
	const [l] = quero.length ? await b.consultar(`SELECT ${quero.join(', ')} FROM ${b.PRI()}.parametros LIMIT 1`, {}, tr) : [{}];
	const v = l || {};
	const sim = (c) => String(v[c] || '').toUpperCase() === 'S';
	const ip = String(v.IP_BALACA_RODOVIARIA || '').trim();
	const porta = String(v.PORTA_BALACA_RODOVIARIA || '').trim();
	return {
		// O desktop só liga a balança com IP e porta preenchidos (porta "0" também não responde)
		balanca: ip && porta && porta !== '0' ? { ip, porta } : null,
		// O desktop só barra a segunda entrada da placa com o parâmetro em 'N'
		multiplas_entradas: String(v.MULTIPLAS_ENTRADAS || 'S').toUpperCase() !== 'N',
		tara_na_entrada: sim('TARA_ENTRADA'),
		mostrar_tipo_peso: sim('INFO_PESAGEM_MANUAL'),
		ticket_gera_recebimento: sim('TIKET_PESAGEM_GERA_RECEBIMENTO') && Number(v.TIPO_RECEBIMENTO_TIKET_PESAGEM) > 0,
		tipo_recebimento_ticket: Number(v.TIPO_RECEBIMENTO_TIKET_PESAGEM) || 0,
		obrigatorios: { placa: sim('OBRIGATORIO_PLACA'), motorista: sim('OBRIGATORIO_MOTORISTA'), produto: sim('OBRIGATORIO_PRODUTO'), cliente: sim('OBRIGATORIO_CLIENTE') },
		campos: { revisao: sim('REVISAO_VISIVAL'), temperatura: sim('REVISAO_TEMPERATURA'), traco: sim('REVISAO_TRACO'), transportadora: sim('REVISAO_TRANSPORTADORA') },
	};
}

/** Empresas liberadas (para o título do ticket), parâmetros, situações e o período inicial. */
async function opcoes({ filiaisEmpresa }) {
	await exigirTabela();
	const hoje = b.agora().data;
	const [empresas, par] = await Promise.all([
		b.consultar(`SELECT e.FILIAL AS codigo, TRIM(COALESCE(NULLIF(TRIM(e.NOME_REDUZ), ''), e.NOME_FANTASIA)) AS nome FROM ${b.PRI()}.empresas e WHERE 1 = 1 ${filiaisEmpresa} ORDER BY e.FILIAL`),
		parametros(),
	]);
	const f = regras.normalizarFiltros({}, hoje);
	return {
		empresas: empresas.map((e) => ({ codigo: Number(e.codigo), texto: `${String(e.codigo).padStart(2, '0')} - ${e.nome || ''}` })),
		parametros: par, situacoes: t.SITUACOES, etapas: t.ETAPAS_NOVA, tipos_peso: t.TIPOS_PESO, periodo: { de: f.de, ate: '' }, hoje,
	};
}

/** Colunas da lista/detalhe com os cadastros ligados (a consulta do desktop). */
function colunas(e) {
	return `p.ID AS id, ${DATA('p.DATA_PESAGEM_ENT')} AS data_ent, p.HORA_PESAGEM_ENT AS hora_ent, ${DATA('p.DATA_PESAGEM_SAI')} AS data_sai, p.HORA_PESAGEM_SAI AS hora_sai,
		p.VEICULO_ID AS veiculo, TRIM(p.PLACA_VEICULO) AS placa, p.CAVALO_ID AS cavalo, TRIM(p.PLACA_CAVALO) AS placa_cavalo,
		p.PESO_1 AS peso_1, p.PESO_2 AS peso_2, p.PESO AS peso, p.DIFERENCA_PESO AS diferenca, p.PESO_NOTA AS peso_nota, ${col(e, 'PESO_TARA_DESCONTO')} AS tara_desconto,
		p.TEMPERATURA AS temperatura, p.OBSERVACAO AS observacao, p.CLIENTE_CONTATO_ID AS contato, TRIM(p.REVISAO) AS revisao, TRIM(p.NOTA) AS nota, TRIM(p.TRACO) AS traco,
		p.USUARIO_ID AS operador, p.PRODUTO_ID AS produto, p.ENTRADASAIDA AS situacao, ${col(e, 'TIPO_PESO_1')} AS tipo_peso_1, ${col(e, 'TIPO_PESO_2')} AS tipo_peso_2,
		${col(e, 'CLIENTE_ID')} AS cliente, ${col(e, 'TRANSPORTADORA_ID')} AS transportadora, ${col(e, 'FORNECEDOR_ID')} AS fornecedor, ${col(e, 'VALOR_TIKET')} AS valor_ticket,
		${col(e, 'MOTORISTA_ID')} AS motorista, ${col(e, 'MOTORISTA_NOME')} AS motorista_nome_digitado, p.NOTA_ID AS nota_id, p.ORCAMENTO_ID AS orcamento_id,
		TRIM(op.NOME) AS operador_nome, nf.NUMERO_NF AS numero_nf, TRIM(pr.DESCRICAO) AS produto_nome,
		CONCAT_WS(' / ', NULLIF(TRIM(cc.IDENTIFICADOR), ''), NULLIF(TRIM(cc.NOME), '')) AS contato_nome,
		TRIM(cl.NOME) AS cliente_nome, TRIM(tr.RAZAO_SOCIAL) AS transportadora_nome, TRIM(fo.RAZAO_SOCIAL) AS fornecedor_nome, TRIM(mo.NOME) AS motorista_nome,
		TRIM(CONCAT_WS(' - ', NULLIF(TRIM(ma.DESCRICAO), ''), NULLIF(TRIM(md.DESCRICAO), ''))) AS veiculo_nome`;
}

function fonte(e) {
	return `FROM ${b.PRI()}.cad_pesagem p
		LEFT JOIN ${b.PUB()}.cad_vend op ON op.CODIGO = p.USUARIO_ID
		LEFT JOIN ${b.PRI()}.cad_nf nf ON nf.CODIGO = p.NOTA_ID AND p.NOTA_ID <> 0
		LEFT JOIN ${b.PUB()}.cad_veic ve ON ve.CODIGO = p.VEICULO_ID AND p.VEICULO_ID <> 0
		LEFT JOIN ${b.PUB()}.cad_marc ma ON ma.CODIGO = ve.MARCA
		LEFT JOIN ${b.PUB()}.cad_mode md ON md.CODIGO = ve.MODELO
		LEFT JOIN ${b.PUB()}.cad_prod pr ON pr.CODIGO = p.PRODUTO_ID AND p.PRODUTO_ID <> 0
		LEFT JOIN ${b.PUB()}.cli_cont cc ON cc.CODIGO = p.CLIENTE_CONTATO_ID AND p.CLIENTE_CONTATO_ID <> 0
		LEFT JOIN ${b.PUB()}.cad_clie cl ON cl.CODIGO = ${col(e, 'CLIENTE_ID')} AND ${col(e, 'CLIENTE_ID')} <> 0
		LEFT JOIN ${b.PUB()}.cad_forn tr ON tr.CODIGO = ${col(e, 'TRANSPORTADORA_ID')} AND ${col(e, 'TRANSPORTADORA_ID')} <> 0
		LEFT JOIN ${b.PUB()}.cad_forn fo ON fo.CODIGO = ${col(e, 'FORNECEDOR_ID')} AND ${col(e, 'FORNECEDOR_ID')} <> 0
		LEFT JOIN ${b.PUB()}.cad_motorista mo ON mo.ID = ${col(e, 'MOTORISTA_ID')} AND ${col(e, 'MOTORISTA_ID')} <> 0`;
}

const limparPlaca = (p) => (/[A-Z0-9]/i.test(String(p || '')) && String(p).trim() !== '0' ? String(p).trim() : '');
const limparHora = (h) => (/^\d{1,2}:\d{2}/.test(String(h || '')) ? String(h).slice(0, 5) : '');

/** Registro da consulta para a tela (números, nomes e o que dá para fazer com ele). */
function paraTela(l) {
	const num = (v) => Number(v) || 0;
	const peso = num(l.peso);
	return {
		id: num(l.id), situacao: l.situacao, situacao_nome: t.SITUACOES[l.situacao] || l.situacao, proxima_etapa: regras.proximaEtapa(l.situacao),
		data_ent: l.data_ent || '', hora_ent: l.data_ent ? limparHora(l.hora_ent) : '', data_sai: l.data_sai || '', hora_sai: l.data_sai ? limparHora(l.hora_sai) : '',
		veiculo: num(l.veiculo), placa: limparPlaca(l.placa), veiculo_nome: l.veiculo_nome || '', cavalo: num(l.cavalo), placa_cavalo: limparPlaca(l.placa_cavalo),
		peso_1: num(l.peso_1), peso_2: num(l.peso_2), peso, peso_liquido: Math.abs(peso), diferenca: num(l.diferenca), peso_nota: num(l.peso_nota),
		tara_desconto: num(l.tara_desconto), tipo_peso_1: l.tipo_peso_1 || 'AUTOMATICO', tipo_peso_2: l.tipo_peso_2 || 'AUTOMATICO',
		temperatura: num(l.temperatura), observacao: l.observacao || '', revisao: l.revisao || '', nota: l.nota || '', traco: l.traco || '',
		operador: num(l.operador), operador_nome: l.operador_nome || '', produto: num(l.produto), produto_nome: l.produto_nome || '',
		cliente: num(l.cliente), cliente_nome: l.cliente_nome || '', contato: num(l.contato), contato_nome: l.contato_nome || '',
		transportadora: num(l.transportadora), transportadora_nome: l.transportadora_nome || '', fornecedor: num(l.fornecedor), fornecedor_nome: l.fornecedor_nome || '',
		motorista: num(l.motorista), motorista_nome: l.motorista_nome || l.motorista_nome_digitado || '',
		valor_ticket: b.r2(l.valor_ticket), nota_id: num(l.nota_id), numero_nf: num(l.numero_nf), orcamento_id: num(l.orcamento_id),
	};
}

/**
 * Lista paginada (ou até LIMITE_EXPORTACAO com limit -1), o total e a soma dos pesos líquidos. `avancado` = filtro
 * avançado (JSON, catalogo.js); `somente_total` = só a contagem, para a tela mostrar quantas o filtro traz.
 */
async function listar(q) {
	const e = await exigirTabela();
	const f = regras.normalizarFiltros(q, b.agora().data);
	const base = regras.condicoes(f);
	const av = catalogo.compilar(q.avancado, (nome) => col(e, nome));
	const where = av ? `${base.where} AND ${av.sql}` : base.where;
	const params = av ? { ...base.params, ...av.repl } : base.params;
	// Os cadastros ligados só entram na contagem quando o filtro avançado pode usá-los
	const [cont] = await b.consultar(`SELECT COUNT(*) AS total, SUM(IF(p.ENTRADASAIDA = 'ENTRADA_SAIDA', ABS(p.PESO), 0)) AS liquido
		${av ? fonte(e) : `FROM ${b.PRI()}.cad_pesagem p`} WHERE ${where}`, params);
	if (String(q.somente_total || '') === '1') return { total: Number(cont.total) || 0 };
	const pagina = f.limit === -1 ? `LIMIT ${t.LIMITE_EXPORTACAO}` : `LIMIT ${f.limit} OFFSET ${f.offset}`;
	const linhas = await b.consultar(`SELECT ${colunas(e)} ${fonte(e)} WHERE ${where} ORDER BY ${regras.ordenacao(f)} ${pagina}`, params);
	return {
		total: Number(cont.total) || 0, peso_liquido_finalizadas: Number(cont.liquido) || 0,
		data: linhas.map(paraTela), filtros: { de: f.de, ate: f.ate },
	};
}

/** A pesagem com os nomes (404 quando não existe). `travar` = SELECT ... FOR UPDATE na transação da gravação. */
async function ler(id, { tr = null, travar = false } = {}) {
	const e = await exigirTabela();
	const [l] = await b.consultar(`SELECT ${colunas(e)} ${fonte(e)} WHERE p.ID = :id${travar ? ' FOR UPDATE' : ''}`, { id: Number(id) || 0 }, tr);
	if (!l) throw new ErroBaixa(404, 'Pesagem não encontrada (pode ter sido excluída).');
	return paraTela(l);
}

/** Densidade do produto (característica com unidade DR), para os m³ do ticket. */
async function densidade(produto) {
	if (!produto) return 0;
	const [d] = await b.consultar(`SELECT cp.VALOR AS valor FROM ${b.PUB()}.carac_prod cp JOIN ${b.PUB()}.caracteristicas c ON c.CODIGO = cp.CARAC
		WHERE cp.PRODUTO = :p AND UPPER(c.UNIDADE) = 'DR' LIMIT 1`, { p: produto }).catch(() => []);
	return Number(d && String(d.valor).replace(',', '.')) || 0;
}

/** Título a receber do ticket já gerado (o desktop gerava um a cada gravação). */
async function tituloTicket(id, tr) {
	const e = await estrutura();
	// baixas-somente-leitura: só confere se o título do ticket existe e se está baixado
	const [l] = await b.consultar(`SELECT CODIGO AS codigo, VALOR AS valor, VALOR_PAGO AS pago, FILIAL AS empresa FROM ${b.FIN()}.ct_receb
		WHERE DOCUMENTO = :doc ORDER BY CODIGO LIMIT 1`, { doc: t.documentoTicket(id, e.tamanhoDocumento) }, tr);
	return l ? { codigo: Number(l.codigo), valor: b.r2(l.valor), recebido: Number(l.pago) > 0, empresa: Number(l.empresa) } : null;
}

/** Detalhe para a prévia/cadastro: a pesagem, os m³ (densidade do produto), o título do ticket e o que dá para fazer. */
async function detalhe(id) {
	const p = await ler(id);
	const [dens, titulo] = await Promise.all([densidade(p.produto), tituloTicket(p.id)]);
	const bloqueios = [];
	if (p.nota_id && p.numero_nf) bloqueios.push(`está ligada à nota fiscal ${p.numero_nf}`);
	return { ...p, metro_cubico: dens > 0 ? b.r2(p.peso_liquido / dens) : 0, titulo_ticket: titulo, bloqueios_exclusao: bloqueios };
}

// ---------------------------------------------------------------- veículo pela placa

/** Veículo pela placa (ou código), a tara pesada hoje e a pesagem em aberto da placa (LocalizaVeiculo do desktop). */
async function veiculo({ placa, codigo, ignorar = 0 }, tr = null) {
	const p = regras.placa(placa);
	const [v] = codigo
		? await b.consultar(`SELECT v.CODIGO AS codigo, TRIM(v.PLACA) AS placa, TRIM(CONCAT_WS(' - ', NULLIF(TRIM(ma.DESCRICAO), ''), NULLIF(TRIM(mo.DESCRICAO), ''))) AS nome, v.PESO_TARA AS tara
			FROM ${b.PUB()}.cad_veic v LEFT JOIN ${b.PUB()}.cad_marc ma ON ma.CODIGO = v.MARCA LEFT JOIN ${b.PUB()}.cad_mode mo ON mo.CODIGO = v.MODELO WHERE v.CODIGO = :c`, { c: Number(codigo) }, tr)
		: p ? await b.consultar(`SELECT v.CODIGO AS codigo, TRIM(v.PLACA) AS placa, TRIM(CONCAT_WS(' - ', NULLIF(TRIM(ma.DESCRICAO), ''), NULLIF(TRIM(mo.DESCRICAO), ''))) AS nome, v.PESO_TARA AS tara
			FROM ${b.PUB()}.cad_veic v LEFT JOIN ${b.PUB()}.cad_marc ma ON ma.CODIGO = v.MARCA LEFT JOIN ${b.PUB()}.cad_mode mo ON mo.CODIGO = v.MODELO
			WHERE REPLACE(REPLACE(UPPER(v.PLACA), '-', ''), ' ', '') = :p ORDER BY v.CODIGO DESC LIMIT 1`, { p: p.replace('-', '') }, tr) : [];
	const placaFinal = v ? regras.placa(v.placa) : p;
	const hoje = b.agora().data;
	const e = await estrutura();
	const [tara] = v ? await b.consultar(`SELECT ID AS id, PESO_1 AS peso, ${col(e, 'TIPO_PESO_1', 'cad_pesagem')} AS tipo, ${DATA('DATA_PESAGEM_ENT')} AS data, HORA_PESAGEM_ENT AS hora
		FROM ${b.PRI()}.cad_pesagem WHERE VEICULO_ID = :v AND DATA_PESAGEM_ENT = :hoje AND ENTRADASAIDA = 'TARA' AND ID <> :ignorar ORDER BY ID DESC LIMIT 1`,
	{ v: v.codigo, hoje, ignorar: Number(ignorar) || 0 }, tr) : [];
	const [aberta] = placaFinal ? await b.consultar(`SELECT ID AS id, ENTRADASAIDA AS situacao FROM ${b.PRI()}.cad_pesagem
		WHERE PLACA_VEICULO = :placa AND ENTRADASAIDA IN ('ENTRADA', 'SAIDA') AND ID <> :ignorar ORDER BY ID DESC LIMIT 1`, { placa: placaFinal, ignorar: Number(ignorar) || 0 }, tr) : [];
	return {
		veiculo: v ? { codigo: Number(v.codigo), placa: placaFinal, nome: v.nome || '', tara: Number(v.tara) || 0 } : null,
		placa: placaFinal,
		tara_hoje: tara ? { id: Number(tara.id), peso: Number(tara.peso) || 0, tipo: tara.tipo || 'AUTOMATICO', data: tara.data, hora: limparHora(tara.hora) || '00:00' } : null,
		aberta: aberta ? { id: Number(aberta.id), situacao: aberta.situacao, situacao_nome: t.SITUACOES[aberta.situacao] } : null,
	};
}

/** Contatos (origem/destino) do cliente (cli_cont). */
async function contatos(cliente) {
	if (!Number(cliente)) return [];
	const l = await b.consultar(`SELECT CODIGO AS codigo, TRIM(IDENTIFICADOR) AS identificador, TRIM(NOME) AS nome FROM ${b.PUB()}.cli_cont WHERE CLIENTE = :c ORDER BY IDENTIFICADOR, NOME`, { c: Number(cliente) });
	return l.map((x) => ({ codigo: Number(x.codigo), texto: [x.identificador, x.nome].filter(Boolean).join(' / ') || `Contato ${x.codigo}` }));
}

// ---------------------------------------------------------------- buscas do cadastro

/**
 * Buscas do cadastro (todas com a permissão da tela, como o desktop, que abria as consultas de cada cadastro):
 * veiculo, motorista, cliente, fornecedor (fornecedor e transportadora), produto e operador.
 */
const BUSCAS = {
	veiculo: {
		sql: (w) => `SELECT v.CODIGO AS codigo, TRIM(v.PLACA) AS titulo, TRIM(CONCAT_WS(' - ', NULLIF(TRIM(ma.DESCRICAO), ''), NULLIF(TRIM(mo.DESCRICAO), ''))) AS subtitulo, v.PESO_TARA AS tara
			FROM ${b.PUB()}.cad_veic v LEFT JOIN ${b.PUB()}.cad_marc ma ON ma.CODIGO = v.MARCA LEFT JOIN ${b.PUB()}.cad_mode mo ON mo.CODIGO = v.MODELO WHERE ${w}`,
		texto: ['v.PLACA', 'ma.DESCRICAO', 'mo.DESCRICAO'], codigo: 'v.CODIGO', ordem: 'v.PLACA',
	},
	motorista: {
		sql: (w) => `SELECT m.ID AS codigo, TRIM(m.NOME) AS titulo, '' AS subtitulo FROM ${b.PUB()}.cad_motorista m WHERE ${w}`,
		texto: ['m.NOME'], codigo: 'm.ID', ordem: 'm.NOME',
	},
	cliente: {
		sql: (w) => `SELECT c.CODIGO AS codigo, TRIM(c.NOME) AS titulo, TRIM(CONCAT_WS(' / ', NULLIF(TRIM(c.CIDADE), ''), NULLIF(TRIM(c.ESTADO), ''))) AS subtitulo
			FROM ${b.PUB()}.cad_clie c WHERE ${w}`,
		texto: ['c.NOME', 'c.APELIDO', 'c.CPF'], codigo: 'c.CODIGO', ordem: 'c.NOME',
	},
	fornecedor: {
		sql: (w) => `SELECT f.CODIGO AS codigo, TRIM(COALESCE(NULLIF(TRIM(f.RAZAO_SOCIAL), ''), f.NOME_FANTASIA)) AS titulo,
			TRIM(CONCAT_WS(' / ', NULLIF(TRIM(f.NOME_FANTASIA), ''), NULLIF(TRIM(f.CIDADE), ''))) AS subtitulo FROM ${b.PUB()}.cad_forn f WHERE ${w}`,
		texto: ['f.RAZAO_SOCIAL', 'f.NOME_FANTASIA', 'f.CNPJ'], codigo: 'f.CODIGO', ordem: 'f.RAZAO_SOCIAL',
	},
	produto: {
		sql: (w, todos) => `SELECT p.CODIGO AS codigo, TRIM(p.DESCRICAO) AS titulo, TRIM(IFNULL(p.NUM_ORIGINAL, '')) AS subtitulo FROM ${b.PUB()}.cad_prod p
			WHERE ${todos ? '' : "p.ATIVO = 'S' AND "}${w}`,
		texto: ['p.DESCRICAO', 'p.NUM_ORIGINAL', 'p.NUM_FABRICANTE'], codigo: 'p.CODIGO', ordem: 'p.DESCRICAO',
	},
	operador: {
		sql: (w, todos) => `SELECT v.CODIGO AS codigo, TRIM(v.NOME) AS titulo, '' AS subtitulo FROM ${b.PUB()}.cad_vend v WHERE ${todos ? '' : "v.ATIVO = 'S' AND "}${w}`,
		texto: ['v.NOME'], codigo: 'v.CODIGO', ordem: 'v.NOME',
	},
};

async function buscar(tipo, q = {}) {
	const def = BUSCAS[tipo];
	if (!def) throw new ErroBaixa(404, 'Busca não encontrada.');
	const termo = String(q.texto || '').trim().slice(0, 60);
	const params = { termo: `%${termo}%`, cod: Number(termo) || 0 };
	const w = termo ? `(${def.texto.map((c) => `${c} LIKE :termo`).join(' OR ')}${/^\d+$/.test(termo) ? ` OR ${def.codigo} = :cod` : ''})` : '1 = 1';
	const limit = Math.min(Math.max(parseInt(q.limit, 10) || 20, 1), 50);
	const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
	const sql = def.sql(w);
	const [linhas, [cont]] = await Promise.all([
		b.consultar(`${sql} ORDER BY ${def.ordem} LIMIT ${limit} OFFSET ${offset}`, params),
		b.consultar(`SELECT COUNT(*) AS n FROM (${sql}) x`, params),
	]);
	return {
		total: Number(cont.n) || 0,
		data: linhas.map((l) => ({ codigo: Number(l.codigo), titulo: l.titulo || '', subtitulo: l.subtitulo || '', ...(l.tara !== undefined ? { tara: Number(l.tara) || 0 } : {}) })),
	};
}

/** Nome de um cadastro pelo código (confere o que a pesagem aponta antes de gravar); '' quando não existe. */
async function nome(tipo, codigo, tr) {
	if (!Number(codigo)) return '';
	const def = BUSCAS[tipo];
	// Inativos também: a pesagem antiga pode apontar para um cadastro desativado depois
	const [l] = await b.consultar(`${def.sql(`${def.codigo} = :c`, true)} LIMIT 1`, { c: Number(codigo) }, tr);
	return l ? l.titulo || String(codigo) : '';
}

/*
 * Modelo do ticket impresso pelo SAX Web (chamado 52517): parâmetros da empresa do login (Empresas > Parâmetros da
 * empresa > Regras das telas > Vendas: pesagem), como o desktop usa a empresa do login no ticket. Base sem o script
 * (script_pesagem_ticket_modelo.sql) ou empresa sem linha em empresa_parametros: o padrão do catálogo.
 */
async function modeloTicket() {
	const { PESAGEM_TICKET_CAMPOS, PESAGEM_TICKET_PADRAO } = require('../../../utils/parametros_catalogo');
	const parametrosCliente = require('../../../utils/parametros_cliente');
	const empresa = await parametrosCliente.empresaDoLogin();
	const chaves = ['pesagem_ticket_campos', 'pesagem_ticket_logo', 'pesagem_ticket_titulo'];
	const colunas = empresa ? await parametrosCliente.colunasExistentes('empresa_parametros', chaves) : [];
	const [l] = colunas.length ? await b.consultar(`SELECT ${colunas.join(', ')} FROM ${b.PRI()}.empresa_parametros WHERE empresa_id = :filial`, { filial: empresa.filial }) : [];
	const v = l || {};
	const escolhidos = [...new Set(String(v.pesagem_ticket_campos || '').split(',').map((x) => x.trim()).filter((k) => PESAGEM_TICKET_CAMPOS[k]))];
	return {
		titulo: String(v.pesagem_ticket_titulo || '').trim() || 'TICKET DE PESAGEM',
		empresa: empresa ? { codigo: Number(empresa.filial), nome: String(empresa.nome_fantasia || '').trim() || String(empresa.razao_social || '').trim() } : null,
		logo: String(v.pesagem_ticket_logo || 'S').toUpperCase() !== 'N',
		campos: escolhidos.length ? escolhidos : PESAGEM_TICKET_PADRAO,
	};
}

module.exports = { estrutura, exigirTabela, parametros, opcoes, modeloTicket, listar, ler, detalhe, densidade, tituloTicket, veiculo, contatos, buscar, nome, OPCIONAIS };
