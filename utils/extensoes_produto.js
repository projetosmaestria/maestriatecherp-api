const helper = require('./helper.util');
const bancoEmpresa = require('./banco_empresa');
const instalados = require('./modulos_instalados');
const licenca = require('./modulos_cliente');

/*
 * Contribuições dos módulos instalados (utils/modulos_instalados.js) ao cadastro de produtos. Cada módulo pode declarar em
 * `produto`:
 *
 *   colunaTeste: 'COLUNA',            // coluna do cad_prod criada pelo script do módulo: sem ela, nada do módulo entra
 *   campos: { nome: { coluna, tipo: 'texto'|'sn'|'inteiro'|'numero', padrao, max } },   // colunas do cad_prod
 *   rotulos: { nome: 'Rótulo na tela e no log' },
 *   conferir(dados, problemas, { antes }),     // validação e normalização próprias (lista de valores, formato)
 *   permissao: { codigo: 'NNNN.NN', mensagem }, // exigida (além de alterar produtos) quando um campo do módulo muda
 *   filtros: { campos: { chave: { rotulo, grupo, tipo, sql } }, colunas: { chave: { rotulo, grupo, tipo, sql } } },
 *   estrutura: {                        // colunas extras nas linhas da estrutura (com_prod)
 *     colunaTeste: 'COLUNA', colunas: { campo: 'COLUNA' },
 *     lerLinha(linha), conferir(linhas, contexto, problemas), semLista(contexto, problemas), textoLog(linha),
 *   },
 *
 * Um módulo entra no cadastro só com a licença da empresa (utils/modulos_cliente.js) e a coluna criada na base dela:
 * sem módulos instalados, ou sem a licença, o cadastro é o de sempre.
 *
 * NUCLEO: campos do próprio SAX Web (sem módulo nem licença) que dependem de um script de banco ainda não aplicado em
 * todas as bases. Usam o mesmo caminho (coluna conferida, leitura, validação, gravação, log, filtro e coluna da grid).
 */

const publico = () => bancoEmpresa.banco('publico');
const temColuna = (...args) => require('../services/ppcp/roteiro').temColuna(...args);

const USO_CONSUMO = 'Uso e consumo pessoal (sem crédito de IBS/CBS)';
const NUCLEO = [{
	nome: 'reforma_tributaria',
	rotulo: 'Reforma tributária',
	nucleo: true,
	produto: {
		// scripts_banco/script_reforma_tributaria_cadastros.sql (chamado 52439)
		colunaTeste: 'USO_CONSUMO_PESSOAL',
		campos: { uso_consumo_pessoal: { coluna: 'USO_CONSUMO_PESSOAL', tipo: 'sn', padrao: 'N' } },
		rotulos: { uso_consumo_pessoal: USO_CONSUMO },
		filtros: {
			campos: { uso_consumo_pessoal: { rotulo: USO_CONSUMO, grupo: 'Fiscal', tipo: 'sn', sql: 'p.USO_CONSUMO_PESSOAL' } },
			colunas: { uso_consumo_pessoal: { rotulo: 'Uso e consumo pessoal', grupo: 'Fiscal', tipo: 'sn', sql: 'p.USO_CONSUMO_PESSOAL' } },
		},
	},
}];

const comProduto = () => [...NUCLEO, ...instalados.listar()].filter((m) => m.produto && m.produto.campos);

/** Módulos com campos no cadastro de produtos ativos para a empresa da requisição (licença + coluna na base). */
async function ativos() {
	const lista = [];
	for (const m of comProduto()) {
		if (!m.nucleo && !(await licenca.licenciado(m.nome))) continue;
		const coluna = m.produto.colunaTeste || Object.values(m.produto.campos)[0].coluna;
		if (await temColuna(`${publico()}.cad_prod`, coluna)) lista.push(m);
	}
	return lista;
}

/** Campos dos módulos ativos (mapa nome → { coluna, tipo, padrao, max }). */
function campos(modulos) {
	return Object.assign({}, ...modulos.map((m) => m.produto.campos));
}

/** Todos os campos dos módulos instalados (para achar a coluna de um campo já validado). */
const todosCampos = () => campos(comProduto());

/** Rótulos dos campos de todos os módulos instalados. */
const rotulos = () => Object.assign({}, ...comProduto().map((m) => m.produto.rotulos || {}));

/** Campo vazio (NULL) vale o padrão do módulo: a tela e o log enxergam o mesmo valor. */
function aplicarPadroes(produto, mapa) {
	for (const [nome, c] of Object.entries(mapa)) {
		if (produto[nome] === null || produto[nome] === undefined) produto[nome] = c.padrao !== undefined ? c.padrao : '';
	}
	return produto;
}

/** Validação própria de cada módulo ativo (acerta `dados` e acrescenta em `problemas`). */
function conferir(modulos, dados, problemas, antes = null) {
	for (const m of modulos) {
		if (typeof m.produto.conferir === 'function') m.produto.conferir(dados, problemas, { antes });
	}
}

/** Algum campo do módulo muda entre o gravado (`antes`, null no produto novo) e o que vai ser gravado? */
function mudou(modulo, dados, antes) {
	return Object.entries(modulo.produto.campos).some(([n, c]) => {
		if (dados[n] === undefined) return false;
		const padrao = c.padrao !== undefined ? c.padrao : '';
		if (!antes) return String(dados[n] ?? '') !== String(padrao);
		return String(dados[n] ?? '') !== String(antes[n] ?? padrao);
	});
}

/**
 * Permissão própria de cada módulo: com algum campo dele (ou a estrutura dele, `estruturaMudou` = Set de nomes) mudando e
 * sem a permissão, devolve a mensagem do 403; senão null.
 */
async function semPermissao(req, modulos, dados, antes, estruturaMudou = new Set()) {
	for (const m of modulos) {
		const p = m.produto.permissao;
		if (!p || !p.codigo) continue;
		if (!mudou(m, dados, antes) && !estruturaMudou.has(m.nome)) continue;
		if (await helper.verificarPermissao(p.codigo, req.userId)) continue;
		return p.mensagem || `Você não tem permissão para alterar os dados do módulo ${m.rotulo} do produto (${p.codigo}).`;
	}
	return null;
}

/** Valores para o log (Sim/Não nas chaves S/N), só dos campos que vieram no produto lido. */
function paraLog(produto, log) {
	for (const [nome, c] of Object.entries(todosCampos())) {
		if (produto[nome] === undefined) continue;
		log[nome] = c.tipo === 'sn' ? ((produto[nome] ?? c.padrao) === 'S' ? 'Sim' : 'Não') : produto[nome];
	}
	return log;
}

// ---------- Filtro avançado e colunas da grid ----------

async function filtros(tipo) {
	const extras = {};
	for (const m of await ativos()) {
		const f = m.produto.filtros || {};
		const lista = typeof f[tipo] === 'function' ? await f[tipo]() : f[tipo];
		Object.assign(extras, lista || {});
	}
	return extras;
}
/** Campos do filtro avançado dos módulos ativos. */
const camposFiltro = () => filtros('campos');
/** Colunas da grid dos módulos ativos. */
const colunasGrid = () => filtros('colunas');

// ---------- Estrutura (com_prod) ----------

/** Módulos com colunas nas linhas da estrutura ativos para a empresa: [{ nome, rotulo, estrutura }] (coluna conferida). */
async function estruturaAtiva(modulos = null) {
	const lista = [];
	for (const m of modulos || await ativos()) {
		const e = m.produto.estrutura;
		if (!e || !e.colunas) continue;
		if (await temColuna(`${publico()}.com_prod`, e.colunaTeste || Object.values(e.colunas)[0])) lista.push(m);
	}
	return lista;
}

/** Colunas extras das linhas: mapa campo → coluna do com_prod. */
const colunasEstrutura = (modulos) => Object.assign({}, ...modulos.map((m) => m.produto.estrutura.colunas));

/** Texto extra de cada linha no log (cada módulo acrescenta o seu). */
function textoLogLinha(linha) {
	return comProduto().map((m) => (m.produto.estrutura && typeof m.produto.estrutura.textoLog === 'function' ? m.produto.estrutura.textoLog(linha) || '' : '')).join('');
}

/** Nomes dos campos do núcleo com a coluna na base da empresa (a tela mostra só esses). */
async function nucleoAtivo() {
	const nomes = [];
	for (const m of NUCLEO) {
		if (await temColuna(`${publico()}.cad_prod`, m.produto.colunaTeste)) nomes.push(...Object.keys(m.produto.campos));
	}
	return nomes;
}

module.exports = {
	ativos, campos, todosCampos, rotulos, aplicarPadroes, conferir, mudou, semPermissao, paraLog,
	camposFiltro, colunasGrid, estruturaAtiva, colunasEstrutura, textoLogLinha, nucleoAtivo,
};
