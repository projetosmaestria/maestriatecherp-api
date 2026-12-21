const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Parâmetros gerais do Pedagógico por empresa (tela "Registro de Parâmetros/Configurações do Pedagógico" do SAX
 * desktop, TFRM_CadastroParametroPedagogico, e a aba Pedagógico de Parâmetros do sistema): tabela pedagogico.parametro,
 * uma linha por empresa (LIG_ID_EMPRESA = FILIAL). No SAX Web ficam no assunto "Pedagógico" de Empresas > Parâmetros da
 * empresa > Regras das telas (catálogo em utils/parametros_catalogo.js, itens com `tabela: 'pedagogico_parametro'`,
 * `coluna` e `pedagogico: true`, que some da tela nas bases sem o Pedagógico).
 *
 * Tipos dos itens:
 *   ped_vinculo  código de um cadastro escolhido numa lista (`fonte`); o desktop grava 0 para "sem vínculo", aqui 0 e
 *                NULL são lidos como "em branco" e "em branco" é gravado como NULL
 *   numero / percentual  gravados como vêm (NULL lido como 0)
 *   sn           CONTRATO_SEM_TURMA: o desktop grava 1 = não permite e 2 = permite (vazio, 0 ou 2 = permite)
 *
 *   status     publico.cad_status (Vendas > Status)
 *   relatorio  publico.relatorio (relatórios do SAX desktop; a pesquisa do desktop nessa tela mostra todos)
 */

const PED = bancoEmpresa.banco('pedagogico');
const PUB = bancoEmpresa.banco('publico');
const TABELA = 'pedagogico_parametro';
const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });

const ehPedagogico = (d) => d && d.tabela === TABELA;
const chavesPedagogico = (cat) => Object.keys(cat).filter((k) => ehPedagogico(cat[k]));

/* Sim/Não guardado como número no desktop (CONTRATO_SEM_TURMA): `numero` = { S, N }; o que não é o N vale Sim */
const deSn = (def, v) => (Number(v) === Number(def.numero.N) ? 'N' : 'S');
const paraSn = (def, v) => (String(v).toUpperCase() === 'N' ? def.numero.N : def.numero.S);

/* Listas de cada fonte: { codigo, texto, ativo } */
const FONTES = {
	status: () => `SELECT CODIGO codigo, TRIM(DESCRICAO) texto, IF(UPPER(COALESCE(SITUACAO, 'True')) = 'FALSE', 'N', 'S') ativo FROM ${PUB}.cad_status`,
	relatorio: () => `SELECT ID_RELATORIO codigo, TRIM(DESCRICAO) texto, 'S' ativo FROM ${PUB}.relatorio`,
};

async function listaDa(fonte) {
	if (!FONTES[fonte]) throw new Error(`Fonte de parâmetro do Pedagógico desconhecida: ${fonte}`);
	return consultar(`${FONTES[fonte]()} ORDER BY 3 DESC, 2`).catch(() => []);
}

/** A tabela existe nesta base? (bases sem o Pedagógico não têm o banco nem a tabela) */
async function existe() {
	return (await consultar(`SHOW TABLES FROM ${PED} LIKE 'parametro'`).catch(() => [])).length > 0;
}

/** Colunas da tabela nesta base (em maiúsculas): coluna nova ainda não aplicada fica de fora. */
async function colunasDaTabela() {
	return new Set((await consultar(`SHOW COLUMNS FROM ${PED}.parametro`).catch(() => [])).map((c) => String(c.Field).toUpperCase()));
}

/** Valor da linha do banco para a tela (sem linha: em branco / zero / Sim, como o desktop mostra). */
function valorDe(def, v) {
	if (def.tipo === 'sn') return deSn(def, v);
	return Number(v) || 0;
}

/** Função filial -> { chave: valor } dos parâmetros do Pedagógico das empresas informadas. */
async function ler(cat, filiais) {
	const chaves = chavesPedagogico(cat);
	const mapa = new Map();
	const lista = (Array.isArray(filiais) ? filiais : [filiais]).map(Number).filter((f) => Number.isInteger(f) && f > 0);
	if (chaves.length && lista.length && (await existe())) {
		const existentes = await colunasDaTabela();
		const lidas = chaves.filter((k) => existentes.has(String(cat[k].coluna).toUpperCase()));
		if (lidas.length) {
			const colunas = lidas.map((k) => `${cat[k].coluna} \`${k}\``).join(', ');
			// Mais de uma linha da mesma empresa (o índice não é único): vale a primeira, como o desktop lê
			const linhas = await consultar(`SELECT LIG_ID_EMPRESA empresa_id, ${colunas} FROM ${PED}.parametro WHERE LIG_ID_EMPRESA IN (:filiais) ORDER BY ID_PARAMETRO`, { filiais: lista });
			for (const l of linhas) if (!mapa.has(Number(l.empresa_id))) mapa.set(Number(l.empresa_id), l);
		}
	}
	return (filial) => Object.fromEntries(chaves.map((k) => {
		const l = mapa.get(Number(filial));
		return [k, valorDe(cat[k], l ? l[k] : null)];
	}));
}

/**
 * `opcoes` dos parâmetros 'ped_vinculo' para a tela (0 = em branco, ativos primeiro e o gravado mesmo inativo ou
 * excluído, para a tela mostrar o valor atual).
 */
async function comOpcoes(assuntos, valores) {
	const tem = assuntos.some((a) => (a.empresa || []).some((c) => c.tipo === 'ped_vinculo'));
	if (!tem) return assuntos;
	const cache = new Map();
	const saida = [];
	for (const a of assuntos) {
		const empresa = [];
		for (const c of a.empresa || []) {
			if (c.tipo !== 'ped_vinculo') { empresa.push(c); continue; }
			if (!cache.has(c.fonte)) cache.set(c.fonte, await listaDa(c.fonte));
			const atual = Number(valores && valores[c.chave]) || 0;
			const opcoes = { 0: c.vazio || 'Em branco' };
			for (const item of cache.get(c.fonte)) {
				if (item.ativo === 'S' || Number(item.codigo) === atual) {
					opcoes[item.codigo] = `${item.codigo} - ${item.texto}${item.ativo === 'S' ? '' : ' (inativo)'}`;
				}
			}
			if (atual && !opcoes[atual]) opcoes[atual] = `${atual} - não existe mais (escolha outro)`;
			empresa.push({ ...c, opcoes });
		}
		saida.push({ ...a, empresa });
	}
	return saida;
}

/** Confere os códigos escolhidos: existem na fonte e, quando mudaram, estão ativos. Devolve a lista de problemas. */
async function problemas(cat, valores, atuais = {}) {
	const lista = [];
	for (const [chave, v] of Object.entries(valores)) {
		if (!ehPedagogico(cat[chave]) || cat[chave].tipo !== 'ped_vinculo' || !v) continue;
		const itens = await listaDa(cat[chave].fonte);
		const item = itens.find((i) => Number(i.codigo) === Number(v));
		if (!item) lista.push(`${cat[chave].rotulo}: o código ${v} não existe`);
		else if (item.ativo !== 'S' && Number(atuais[chave]) !== Number(v)) lista.push(`${cat[chave].rotulo}: "${item.texto}" está inativo`);
	}
	return lista;
}

/** Valor da tela para a coluna do banco. */
function paraBanco(def, v) {
	if (def.tipo === 'sn') return paraSn(def, v);
	if (def.tipo === 'ped_vinculo') return Number(v) || null;
	return v === null || v === undefined || v === '' ? null : Number(v);
}

/** Grava os parâmetros do Pedagógico da empresa (atualiza a linha da empresa ou cria uma). */
async function gravar(cat, valores, filial) {
	const existentes = await colunasDaTabela();
	const chaves = Object.keys(valores).filter((k) => ehPedagogico(cat[k]) && existentes.has(String(cat[k].coluna).toUpperCase()));
	if (!chaves.length) return;
	const repl = { filial, ...Object.fromEntries(chaves.map((k) => [k, paraBanco(cat[k], valores[k])])) };
	const [linha] = await consultar(`SELECT ID_PARAMETRO id FROM ${PED}.parametro WHERE LIG_ID_EMPRESA = :filial ORDER BY ID_PARAMETRO LIMIT 1`, { filial });
	if (linha) {
		await principal.query(`UPDATE ${PED}.parametro SET ${chaves.map((k) => `${cat[k].coluna} = :${k}`).join(', ')} WHERE ID_PARAMETRO = :id`, { replacements: { ...repl, id: linha.id } });
	} else {
		await principal.query(`INSERT INTO ${PED}.parametro (LIG_ID_EMPRESA, ${chaves.map((k) => cat[k].coluna).join(', ')}) VALUES (:filial, ${chaves.map((k) => `:${k}`).join(', ')})`, { replacements: repl });
	}
}

/** Texto do vínculo para o log ("Em branco" ou o código). */
const legivel = (v) => (Number(v) > 0 ? String(Number(v)) : 'Em branco');

/** Assuntos sem o do Pedagógico quando a base não tem o Pedagógico. */
async function semAssuntoSeAusente(assuntos) {
	const doPedagogico = (a) => (a.empresa || []).some((c) => c.pedagogico);
	if (!assuntos.some(doPedagogico) || (await existe())) return assuntos;
	return assuntos.filter((a) => !doPedagogico(a));
}

module.exports = { TABELA, ehPedagogico, chavesPedagogico, existe, ler, comOpcoes, problemas, gravar, legivel, listaDa, semAssuntoSeAusente, _teste: { deSn, paraSn, paraBanco, valorDe } };
