const { QueryTypes } = require('sequelize');
const financeiro = require('../../databases/sq_financeiro');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Variáveis de cada bloco com variáveis ("variavel" ou "misto") dos modelos de DRE (tabela dre_modelo_bloco_variavel, desde 23/12/2026):
 * um bloco soma ou subtrai uma ou mais variáveis (OPERADOR). A coluna antiga dre_modelo_bloco.VARIAVEL_ID continua
 * gravada com a primeira variável do bloco: base sem script_dre_bloco_variaveis.sql segue com uma variável por bloco.
 */

const VERIFICAR_DE_NOVO_MS = 5 * 60 * 1000;
const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => financeiro.query(sql, { replacements, type: QueryTypes.SELECT });

// Existência da tabela, por empresa: "sim" fica guardado; "não" é conferido de novo a cada 5 minutos
const estado = bancoEmpresa.porEmpresa(() => ({ tabela: null, conferidoEm: 0 }));

async function temTabela() {
	const e = estado();
	if (e.tabela === true || (e.tabela === false && Date.now() - e.conferidoEm < VERIFICAR_DE_NOVO_MS)) return e.tabela;
	try {
		const [r] = await consultar(`SELECT COUNT(*) qtd FROM information_schema.TABLES
			WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'dre_modelo_bloco_variavel'`, { banco: `${P()}_financeiro` });
		e.tabela = Number(r && r.qtd) === 1;
	} catch (erro) {
		e.tabela = false;
	}
	e.conferidoEm = Date.now();
	return e.tabela;
}

// Confere na primeira consulta de cada empresa: os catálogos síncronos da grid e do filtro avançado já veem a tabela
require('../../databases/fachada').aoAbrirEmpresa(() => { temTabela().catch(() => {}); });

/** Resultado já conhecido da conferência (sem consultar). */
const tabelaConhecida = () => estado().tabela === true;

/** Subconsulta (BLOCO_ID, VARIAVEL_ID) com todas as variáveis usadas nos blocos, para juntar com dre_modelo_bloco. */
const sqlUso = () => `(SELECT CODIGO BLOCO_ID, VARIAVEL_ID FROM dre_modelo_bloco WHERE VARIAVEL_ID IS NOT NULL${tabelaConhecida()
	? ' UNION SELECT BLOCO_ID, VARIAVEL_ID FROM dre_modelo_bloco_variavel' : ''})`;

/** Variáveis enviadas num bloco: lista "variaveis" ou, no formato antigo, só "variavel_id" (somando). */
function lerDoBloco(b) {
	if (Array.isArray(b && b.variaveis) && b.variaveis.length) {
		return b.variaveis.map((v) => ({ variavel_id: parseInt(v && v.variavel_id, 10) || null, operador: v && v.operador === '-' ? '-' : '+' }));
	}
	const unica = parseInt(b && b.variavel_id, 10) || null;
	return unica ? [{ variavel_id: unica, operador: '+' }] : [];
}

/** Linhas gravadas dos blocos: [{ bloco, variavel, operador }] na ordem do cadastro (vazio sem a tabela). */
async function lerGravadas(blocos) {
	if (!blocos.length || !(await temTabela())) return [];
	return consultar(`SELECT BLOCO_ID bloco, VARIAVEL_ID variavel, OPERADOR operador FROM \`${P()}_financeiro\`.dre_modelo_bloco_variavel
		WHERE BLOCO_ID IN (:blocos) ORDER BY CODIGO`, { blocos });
}

/** Grava as variáveis de um bloco recém-criado, na transação do modelo. */
async function gravar(bloco, variaveis, transaction) {
	if (!variaveis.length || !(await temTabela())) return;
	await financeiro.query(`INSERT INTO dre_modelo_bloco_variavel (BLOCO_ID, VARIAVEL_ID, OPERADOR) VALUES ${variaveis.map(() => '(?, ?, ?)').join(', ')}`,
		{ replacements: variaveis.flatMap((v) => [bloco, v.variavel_id, v.operador]), transaction });
}

module.exports = { temTabela, tabelaConhecida, sqlUso, lerDoBloco, lerGravadas, gravar };
