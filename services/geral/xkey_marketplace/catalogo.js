/*
 * Catálogos gerados da definição de cada cadastro do Xkey Marketplace (definicoes.js): os campos do filtro avançado,
 * as colunas da grid e o formulário que a tela monta. `usos` = os usos que o banco tem (consulta.usosDoBanco).
 */

const TIPOS_FILTRO = { texto: 'texto', inteiro: 'numero', data: 'data', sn: 'sn', opcao: 'lista', referencia: 'numero' };
const TIPOS_COLUNA = { texto: 'texto', inteiro: 'numero', data: 'data', sn: 'sn', opcao: 'opcao', referencia: 'referencia' };

const emUsoSql = (usos) => (usos.length ? `IF(${usos.map((u) => `${u.sql} > 0`).join(' OR ')}, 'S', 'N')` : "'N'");

/** Campos do filtro avançado. */
function campos(def, usos) {
	const c = { codigo: { rotulo: 'Código', grupo: 'Cadastro', tipo: 'numero', sql: 'x.ID' } };
	for (const [chave, campo] of Object.entries(def.campos)) {
		c[chave] = {
			rotulo: campo.tipo === 'referencia' ? `${campo.rotulo} (código)` : campo.rotulo, grupo: 'Cadastro', tipo: TIPOS_FILTRO[campo.tipo], sql: `x.${campo.coluna}`,
			...(campo.tipo === 'opcao' ? { opcoes: Object.entries(campo.opcoes).map(([valor, rotulo]) => ({ valor, rotulo })), valorTexto: true } : {}),
		};
	}
	for (const [chave, sql] of Object.entries(def.extras || {})) c[chave] = { rotulo: chave === 'categoria_nome' ? 'Nome da categoria' : 'Nome da tabela de preço', grupo: 'Cadastro', tipo: 'texto', sql };
	if (usos.length) {
		usos.forEach((u) => { c[`uso_${u.chave}`] = { rotulo: `Usado em ${u.rotulo}`, grupo: 'Uso', tipo: 'numero', sql: u.sql }; });
		c.em_uso = { rotulo: 'Em uso', grupo: 'Uso', tipo: 'sn', sql: emUsoSql(usos) };
	}
	return c;
}

/** Colunas da grid (padrao: as da grid do desktop). */
function colunas(def, usos) {
	const c = { codigo: { rotulo: 'Cód.', grupo: 'Cadastro', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' } };
	for (const [chave, campo] of Object.entries(def.campos)) {
		c[chave] = {
			rotulo: campo.rotulo, grupo: 'Cadastro', tipo: TIPOS_COLUNA[campo.tipo], padrao: chave !== 'data_cadastro' || def.chave !== 'canais',
			dado: chave, ordem: chave, ...(chave === 'descricao' ? { fixa: true } : {}),
		};
	}
	if (usos.length) c.uso = { rotulo: 'Uso', grupo: 'Uso', tipo: 'uso', padrao: true, dado: 'uso' };
	return c;
}

/** Ordenações permitidas: código e cada campo. */
function ordenacoes(def) {
	const o = { codigo: 'x.ID' };
	for (const [chave, campo] of Object.entries(def.campos)) o[chave] = campo.tipo === 'referencia' && def.extras ? Object.values(def.extras)[0] : `x.${campo.coluna}`;
	return o;
}

/** Formulário para a tela (sem SQL): campos na ordem, com tipo, obrigatório, tamanho, opções, padrão e ajuda. */
function formulario(def) {
	return Object.entries(def.campos).map(([chave, c]) => ({
		chave, rotulo: c.rotulo, tipo: c.tipo, obrigatorio: !!c.obrigatorio, max: c.max || null, ajuda: c.ajuda || '',
		padrao: c.padrao || null, opcoes: c.opcoes || null, referencia: c.referencia ? c.referencia.cadastro : null,
	}));
}

const ATALHOS = (usos) => (usos.length ? [
	{ nome: 'Em uso', definicao: { op: 'E', itens: [{ campo: 'em_uso', operador: 'sim' }] } },
	{ nome: 'Sem uso', definicao: { op: 'E', itens: [{ campo: 'em_uso', operador: 'nao' }] } },
	{ nome: 'Inativos', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'nao' }] } },
] : [{ nome: 'Inativos', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'nao' }] } }]);

module.exports = { campos, colunas, ordenacoes, formulario, ATALHOS, emUsoSql };
