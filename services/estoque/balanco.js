const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * BALANÇO DE INVENTÁRIO × MOVIMENTO DE ESTOQUE (conferência compartilhada; só leitura).
 *
 * Mesma regra do desktop (_Shared/uFuncoesEstoque.pas: balancoAberto e balancoEncerrado), usada antes de gravar um
 * movimento pela rotina única de estoque (services/estoque/movimento.js):
 *   - balanço ABERTO (SITUACAO = 'A') da marca, do grupo e/ou do setor do movimento bloqueia;
 *   - balanço ENCERRADO (E/R) com encerramento depois do momento do movimento bloqueia (movimento retroativo).
 * Correção do desktop: lá a condição é "MARCA = 0 OR MARCA = :marca"; o banco grava NULL para "todas" (as colunas têm
 * chave estrangeira para marcas, grupos e setores, então 0 não é gravado) e o desktop nunca encontrava esses balanços.
 * Aqui nulo ou zero valem como "todas", que é o sentido do balanço.
 *
 *   await balanco.bloqueio({ marca, grupo, setor, momento }, { transaction })   mensagem do bloqueio ou null
 *   await balanco.bloqueioProduto({ produto, setor, momento }, { transaction })  idem, lendo marca e grupo do produto
 *
 * Usado por: Acertos de estoque (controllers/compra/acerto_estoque.js) e encerramento da ordem de produção
 * (controllers/ppcp/ordens_producao_encerramento.js).
 */

const numero = (v) => Number(v) || 0;
const TODOS = (coluna, parametro) => `(${coluna} IS NULL OR ${coluna} = 0 OR ${coluna} = :${parametro})`;

function consultar(sql, replacements, transaction) {
	return principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
}

/** Trecho "da marca 3, do grupo 5 e do setor 1" com o que o balanço restringe. */
function alcance(b) {
	const partes = [];
	if (numero(b.MARCA)) partes.push(`a marca ${b.MARCA}`);
	if (numero(b.GRUPO)) partes.push(`o grupo ${b.GRUPO}`);
	if (numero(b.SETOR)) partes.push(`o setor ${b.SETOR}`);
	if (!partes.length) return 'todas as marcas, grupos e setores';
	return partes.length === 1 ? partes[0] : `${partes.slice(0, -1).join(', ')} e ${partes[partes.length - 1]}`;
}

const dataBr = (d) => {
	const t = d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t.split('-').reverse().join('/') : t;
};

/**
 * Mensagem do bloqueio (para 409/422) ou null quando o movimento pode ser gravado.
 * momento: 'AAAA-MM-DD HH:MM:SS' do movimento (padrão: agora, no relógio do banco).
 */
async function bloqueio({ marca = 0, grupo = 0, setor = 0, momento = null } = {}, { transaction } = {}) {
	const PRI = bancoEmpresa.banco('principal');
	const r = { marca: numero(marca), grupo: numero(grupo), setor: numero(setor), momento };
	const cond = `${TODOS('MARCA', 'marca')} AND ${TODOS('GRUPO', 'grupo')} AND ${TODOS('SETOR', 'setor')}`;
	const [aberto] = await consultar(`SELECT CODIGO, MARCA, GRUPO, SETOR FROM ${PRI}.balancos WHERE SITUACAO = 'A' AND ${cond} ORDER BY CODIGO LIMIT 1`, r, transaction);
	if (aberto) {
		return `Há um balanço de inventário aberto (nº ${aberto.CODIGO}) para ${alcance(aberto)}: não é possível movimentar o estoque até ele ser encerrado.`;
	}
	const [encerrado] = await consultar(`SELECT CODIGO, MARCA, GRUPO, SETOR, DATA_ENCER, TIME_FORMAT(HORA_ENCER, '%H:%i') HORA_ENCER FROM ${PRI}.balancos
		WHERE SITUACAO IN ('E', 'R') AND ${cond} AND CONCAT(DATA_ENCER, ' ', HORA_ENCER) > ${momento ? ':momento' : 'NOW()'}
		ORDER BY DATA_ENCER DESC, HORA_ENCER DESC LIMIT 1`, r, transaction);
	if (encerrado) {
		return `Não é possível movimentar o estoque com data anterior ao encerramento do balanço nº ${encerrado.CODIGO} (${dataBr(encerrado.DATA_ENCER)} ${encerrado.HORA_ENCER}) de ${alcance(encerrado)}.`;
	}
	return null;
}

/** Igual a bloqueio(), com a marca e o grupo lidos do cadastro do produto. */
async function bloqueioProduto({ produto, setor = 0, momento = null } = {}, { transaction } = {}) {
	const [p] = await consultar(`SELECT MARCA, GRUPO FROM ${bancoEmpresa.banco('publico')}.cad_prod WHERE CODIGO = :produto`, { produto: numero(produto) }, transaction);
	return bloqueio({ marca: p ? p.MARCA : 0, grupo: p ? p.GRUPO : 0, setor, momento }, { transaction });
}

module.exports = { bloqueio, bloqueioProduto, alcance };
