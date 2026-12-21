/*
 * Mala direta de clientes (SAX desktop: TForm_EtiqClientes, Utilitários > Etiquetas > 086 - Clientes): regras puras,
 * testadas sem banco. Leitura dos filtros da tela, condições SQL (sempre com parâmetros) e as colunas do endereço
 * escolhido. A consulta fica em ./consulta.js.
 *
 * Diferenças intencionais em relação ao desktop (docs/mala_direta/01_levantamento.md):
 *   - SQL com parâmetros (o desktop concatenava cidade e estado entre aspas e montava listas de códigos no texto);
 *   - forma de pagamento por EXISTS em cliente_formas_pagamento (o desktop usava o apelido cfp sem o JOIN e dava erro);
 *   - "comprou após" e "não comprou após" só com notas de cliente (CLI_FOR = 'C') e por EXISTS / NOT EXISTS
 *     (o desktop juntava cad_nf sem o tipo, repetia o cliente por nota e montava um NOT IN com todos os códigos);
 *   - aniversário que vira o ano (de 15/12 a 15/01) funciona; datas vazias (0000-00-00) ficam de fora.
 */

class ErroMalaDireta extends Error {
	constructor(message, status = 422, detalhes) {
		super(message);
		this.status = status;
		this.detalhes = detalhes;
	}
}

const ENDERECOS = { PRINCIPAL: 'Principal', COBRANCA: 'Cobrança', ENTREGA: 'Entrega' };
const TIPOS = { CLIENTES: 'Clientes', SOCIOS: 'Sócios dos clientes' };
const PESSOAS = { TODAS: 'Todas', FISICA: 'Física', JURIDICA: 'Jurídica' };
const ATIVOS = { TODOS: 'Todos', S: 'Sim', N: 'Não' };
const COMPRAS = { TODOS: 'Todos', COMPROU_APOS: 'Comprou a partir da data', NAO_COMPROU_APOS: 'Não comprou depois da data' };
const ORDENS = { CODIGO: 'Código', NOME: 'Nome', CIDADE: 'Estado, cidade e nome' };
const ORDEM_SQL = { CODIGO: 'C.CODIGO', NOME: 'C.NOME, C.CODIGO', CIDADE: 'C.ESTADO, C.CIDADE, C.NOME, C.CODIGO' };

// Teto da listagem (a geração aceita até 2.000 registros por vez)
const MAX_LISTAGEM = 5000;

const texto = (v, max = 100) => String(v ?? '').trim().slice(0, max);
const inteiro = (v) => {
	const n = Number(String(v ?? '').trim());
	return Number.isInteger(n) && n > 0 ? n : 0;
};
const sn = (v) => ['S', 'SIM', '1', 'TRUE'].includes(String(v ?? '').trim().toUpperCase());
/** Lista de códigos ("1,2,3" ou array), sem repetir; `decodificar` desfaz o código da tela (hash). */
function listaCodigos(v, decodificar = (x) => x) {
	const bruto = Array.isArray(v) ? v : String(v ?? '').split(',');
	return [...new Set(bruto.map((x) => inteiro(decodificar(String(x).trim()))).filter(Boolean))];
}
function opcao(v, mapa, padrao, invalido, problemas) {
	const t = String(v ?? '').trim().toUpperCase();
	if (!t) return padrao;
	if (mapa[t]) return t;
	problemas.push(`${invalido}: use ${Object.keys(mapa).join(', ')}`);
	return padrao;
}

/** "dd/mm" → "MMDD" (para comparar dia e mês); '' quando vazio; null quando inválido. */
function diaMes(v) {
	const t = String(v ?? '').trim();
	if (!t) return '';
	const m = /^(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?$/.exec(t) || /^\d{4}-(\d{2})-(\d{2})$/.exec(t);
	if (!m) return null;
	const [dia, mes] = t.includes('-') ? [Number(m[2]), Number(m[1])] : [Number(m[1]), Number(m[2])];
	const dias = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
	if (mes < 1 || mes > 12 || dia < 1 || dia > dias[mes - 1]) return null;
	return `${String(mes).padStart(2, '0')}${String(dia).padStart(2, '0')}`;
}

/** "dd/mm/aaaa" ou "aaaa-mm-dd" → "aaaa-mm-dd"; '' vazio; null inválido. */
function data(v) {
	const t = String(v ?? '').trim();
	if (!t) return '';
	let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
	const [a, me, d] = m ? [m[3], m[2], m[1]] : ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t)) ? [m[1], m[2], m[3]] : []);
	if (!a) return null;
	const dt = new Date(Date.UTC(Number(a), Number(me) - 1, Number(d)));
	if (dt.getUTCFullYear() !== Number(a) || dt.getUTCMonth() !== Number(me) - 1 || dt.getUTCDate() !== Number(d)) return null;
	return `${a}-${String(me).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * Filtros da tela normalizados. Problemas de preenchimento saem juntos (ErroMalaDireta 422 com `erros`).
 * `decodificar` desfaz os códigos que a tela manda codificados (cliente, vendedor, rede, forma de pagamento).
 */
function filtros(q = {}, decodificar = (x) => x) {
	const problemas = [];
	const cod = (v) => inteiro(decodificar(String(v ?? '').trim()));
	const f = {
		texto: texto(q.texto),
		cliente: cod(q.cliente),
		codigo_de: inteiro(q.codigo_de),
		codigo_ate: inteiro(q.codigo_ate),
		vendedor: cod(q.vendedor),
		rede_grupo: cod(q.rede_grupo),
		forma_pagamento: cod(q.forma_pagamento),
		atividades: listaCodigos(q.atividades),
		sem_atividade: sn(q.sem_atividade),
		regioes: listaCodigos(q.regioes),
		subregioes: listaCodigos(q.subregioes),
		sem_subregiao: sn(q.sem_subregiao),
		aniversario_de: diaMes(q.aniversario_de),
		aniversario_ate: diaMes(q.aniversario_ate),
		ativo: opcao(q.ativo, ATIVOS, 'TODOS', 'Situação (ativo) inválida', problemas),
		pessoa: opcao(q.pessoa, PESSOAS, 'TODAS', 'Tipo de pessoa inválido', problemas),
		cidade: texto(q.cidade, 50),
		estado: texto(q.estado, 2).toUpperCase(),
		tipo: opcao(q.tipo, TIPOS, 'CLIENTES', 'Tipo inválido (clientes ou sócios)', problemas),
		so_contatos: sn(q.so_contatos),
		nunca_faturou: sn(q.nunca_faturou),
		compra: opcao(q.compra, COMPRAS, 'TODOS', 'Filtro de compras inválido', problemas),
		compra_data: data(q.compra_data),
		ordem: opcao(q.ordem, ORDENS, 'NOME', 'Ordem inválida', problemas),
		endereco: opcao(q.endereco, ENDERECOS, 'PRINCIPAL', 'Endereço inválido', problemas),
	};
	if (f.aniversario_de === null) problemas.push('Aniversário "de" inválido: use dd/mm');
	if (f.aniversario_ate === null) problemas.push('Aniversário "até" inválido: use dd/mm');
	if (f.compra_data === null) problemas.push('Data das compras inválida: use dd/mm/aaaa');
	if (f.compra !== 'TODOS' && !f.compra_data) problemas.push('Informe a data das compras');
	if (f.codigo_de && f.codigo_ate && f.codigo_de > f.codigo_ate) problemas.push('Código inicial maior que o final');
	if (f.compra !== 'TODOS' && f.nunca_faturou) problemas.push('"Nunca faturou" não combina com o filtro de compras');
	// Sócios só existem em pessoa jurídica (como no desktop)
	if (f.tipo === 'SOCIOS') f.pessoa = 'JURIDICA';
	if (problemas.length) throw new ErroMalaDireta(problemas.join('; '), 422, { erros: problemas });
	return f;
}

/**
 * Condições do WHERE (C = cad_clie, CS = cli_socios) e os parâmetros. `pub`/`pri` = nomes dos bancos publico/principal.
 */
function condicoes(f, { pub, pri }) {
	const w = ['C.CODIGO <> 0'];
	const r = {};
	if (f.cliente) { w.push('C.CODIGO = :cliente'); r.cliente = f.cliente; }
	if (f.codigo_de) { w.push('C.CODIGO >= :codigo_de'); r.codigo_de = f.codigo_de; }
	if (f.codigo_ate) { w.push('C.CODIGO <= :codigo_ate'); r.codigo_ate = f.codigo_ate; }
	if (f.texto) {
		// Cada palavra no nome, apelido ou CPF/CNPJ (com ou sem pontuação)
		f.texto.split(/\s+/).filter(Boolean).slice(0, 8).forEach((p, i) => {
			const digitos = p.replace(/\D/g, '');
			w.push(`(C.NOME LIKE :t${i} OR C.APELIDO LIKE :t${i}${digitos.length >= 3 ? ` OR REPLACE(REPLACE(REPLACE(C.CPF, '.', ''), '-', ''), '/', '') LIKE :d${i}` : ''})`);
			r[`t${i}`] = `%${p}%`;
			if (digitos.length >= 3) r[`d${i}`] = `%${digitos}%`;
		});
	}
	if (f.vendedor) { w.push('C.VENDEDOR = :vendedor'); r.vendedor = f.vendedor; }
	if (f.rede_grupo) { w.push('C.REDE_GRUPO = :rede_grupo'); r.rede_grupo = f.rede_grupo; }
	if (f.forma_pagamento) {
		w.push(`EXISTS (SELECT 1 FROM ${pub}.cliente_formas_pagamento cfp WHERE cfp.CLIENTE_ID = C.CODIGO AND cfp.FORMA_PAGAMENTO_ID = :forma_pagamento)`);
		r.forma_pagamento = f.forma_pagamento;
	}
	if (f.atividades.length || f.sem_atividade) {
		const ou = [];
		if (f.atividades.length) { ou.push(`EXISTS (SELECT 1 FROM ${pub}.cli_ativ ca WHERE ca.CLIENTE = C.CODIGO AND ca.ATIVIDADE IN (:atividades))`); r.atividades = f.atividades; }
		if (f.sem_atividade) ou.push(`NOT EXISTS (SELECT 1 FROM ${pub}.cli_ativ ca WHERE ca.CLIENTE = C.CODIGO AND ca.ATIVIDADE > 0)`);
		w.push(`(${ou.join(' OR ')})`);
	}
	if (f.regioes.length || f.subregioes.length || f.sem_subregiao) {
		const ou = [];
		if (f.subregioes.length) { ou.push(`EXISTS (SELECT 1 FROM ${pub}.clientes_subregiao cs WHERE cs.CLIENTE = C.CODIGO AND cs.SUBREGIAO IN (:subregioes))`); r.subregioes = f.subregioes; }
		if (f.regioes.length) {
			ou.push(`EXISTS (SELECT 1 FROM ${pub}.clientes_subregiao cs JOIN ${pub}.subregioes sr ON sr.CODIGO = cs.SUBREGIAO WHERE cs.CLIENTE = C.CODIGO AND sr.REGIAO IN (:regioes))`);
			r.regioes = f.regioes;
		}
		if (f.sem_subregiao) ou.push(`NOT EXISTS (SELECT 1 FROM ${pub}.clientes_subregiao cs WHERE cs.CLIENTE = C.CODIGO)`);
		w.push(`(${ou.join(' OR ')})`);
	}
	if (f.aniversario_de || f.aniversario_ate) {
		const col = f.tipo === 'SOCIOS' ? 'CS.DATA_NASC' : 'C.DATA_NASC';
		const md = `DATE_FORMAT(${col}, '%m%d')`;
		w.push(`${col} > '1900-01-01'`);
		const de = f.aniversario_de || '0101';
		const ate = f.aniversario_ate || '1231';
		// De 15/12 a 15/01: vira o ano
		w.push(de <= ate ? `${md} BETWEEN :niver_de AND :niver_ate` : `(${md} >= :niver_de OR ${md} <= :niver_ate)`);
		r.niver_de = de;
		r.niver_ate = ate;
	}
	if (f.ativo !== 'TODOS') { w.push('C.ATIVO = :ativo'); r.ativo = f.ativo; }
	if (f.pessoa !== 'TODAS') { w.push('C.FIS_JUR = :fis_jur'); r.fis_jur = f.pessoa === 'FISICA' ? 'F' : 'J'; }
	if (f.cidade) { w.push('C.CIDADE = :cidade'); r.cidade = f.cidade; }
	if (f.estado) { w.push('C.ESTADO = :estado'); r.estado = f.estado; }
	if (f.so_contatos) w.push("C.CLIENTE_CONTATO = 'S'");
	const nota = `SELECT 1 FROM ${pri}.cad_nf nf WHERE nf.CLI_FOR = 'C' AND nf.CODIGO_CLI_FOR = C.CODIGO`;
	if (f.nunca_faturou) w.push(`NOT EXISTS (${nota})`);
	if (f.compra === 'COMPROU_APOS') {
		w.push(`EXISTS (${nota} AND nf.DATA_EMISSAO >= :compra_data)`);
		r.compra_data = f.compra_data;
	} else if (f.compra === 'NAO_COMPROU_APOS') {
		// Já comprou (até a data) e não comprou depois dela
		w.push(`EXISTS (${nota} AND nf.DATA_EMISSAO <= :compra_data)`, `NOT EXISTS (${nota} AND nf.DATA_EMISSAO > :compra_data)`);
		r.compra_data = f.compra_data;
	}
	if (f.tipo === 'SOCIOS') w.push("TRIM(CS.SOCIO) <> ''");
	return { sql: w.join('\n\t\tAND '), replacements: r };
}

// Colunas do endereço: cobrança/entrega só quando a rua do endereço escolhido está preenchida (senão o principal)
const CAMPOS_ENDERECO = [['ENDERECO', 'P_ENDERECO'], ['NUMERO', 'P_NUMERO'], ['COMPLEMENTO', 'P_COMPL'], ['BAIRRO', 'P_BAIRRO'], ['CEP', 'P_CEP'], ['CIDADE', 'P_CIDADE'], ['ESTADO', 'P_UF'], ['PAIS', 'P_PAIS_COD']];
/** Expressão SQL de um campo do endereço escolhido. */
function campoEndereco(endereco, campo) {
	const suf = { COBRANCA: '_C', ENTREGA: '_E' }[endereco];
	return suf ? `IF(TRIM(C.ENDERECO${suf}) <> '', C.${campo}${suf}, C.${campo})` : `C.${campo}`;
}
function colunasEndereco(endereco) {
	return CAMPOS_ENDERECO.map(([c, a]) => `${campoEndereco(endereco, c)} ${a}`).join(', ');
}

const dt = (col) => `IF(${col} IS NULL OR ${col} < '1900-01-02', '', DATE_FORMAT(${col}, '%d/%m/%Y'))`;

/** SELECT ... FROM ... com as colunas da grid e da etiqueta (prefixo P_ = pessoa, como services/etiquetas/dados.js). */
function selecao(f, { pub }) {
	const socios = f.tipo === 'SOCIOS';
	return `SELECT C.CODIGO P_CODIGO, C.NOME P_NOME, C.APELIDO P_APELIDO, C.CPF P_DOC, C.RG P_IE, ${colunasEndereco(f.endereco)},
			(SELECT PA.NOME FROM ${pub}.paises PA WHERE PA.CODIGO = ${campoEndereco(f.endereco, 'PAIS')}) P_PAIS_NOME,
			C.TELEFONE_COM P_FONE, C.TELEFONE_RES P_FONE_RES, C.CELULAR P_CELULAR, C.EMAIL P_EMAIL, C.FIS_JUR, C.ATIVO,
			${dt('C.DATA_NASC')} P_NASC, C.VENDEDOR VEND_CODIGO, V.NOME VEND_NOME, V.APELIDO VEND_APELIDO,
			(SELECT ct.NOME FROM ${pub}.cli_cont ct WHERE ct.CLIENTE = C.CODIGO ORDER BY ct.SEQUENCIA = 1 DESC, ct.SEQUENCIA, ct.CODIGO LIMIT 1) CONTATO,
			${socios ? `CS.CODIGO SOCIO_ID, CS.SOCIO, CS.CPF SOCIO_CPF, ${dt('CS.DATA_NASC')} SOCIO_NASC` : 'NULL SOCIO_ID, NULL SOCIO, NULL SOCIO_CPF, NULL SOCIO_NASC'}
		FROM ${pub}.cad_clie C
		${socios ? `JOIN ${pub}.cli_socios CS ON CS.CLIENTE = C.CODIGO` : ''}
		LEFT JOIN ${pub}.cad_vend V ON V.CODIGO = C.VENDEDOR AND C.VENDEDOR > 0`;
}

const ordem = (f) => `${ORDEM_SQL[f.ordem]}${f.tipo === 'SOCIOS' ? ', CS.SEQUENCIA, CS.CODIGO' : ''}`;

module.exports = {
	ErroMalaDireta, ENDERECOS, TIPOS, PESSOAS, ATIVOS, COMPRAS, ORDENS, MAX_LISTAGEM,
	filtros, condicoes, selecao, ordem, colunasEndereco, diaMes, data, listaCodigos,
};
