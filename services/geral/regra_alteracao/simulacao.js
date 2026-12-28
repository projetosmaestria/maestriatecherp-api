const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const bancoEmpresa = require('../../../utils/banco_empresa');
const regras = require('./regras');
const conhecimentos = require('./conhecimentos');

/*
 * Simulação de uma regra de imposto antes de salvar: recalcula as notas recentes com as regras atuais e com a nova.
 * A regra é gravada de verdade dentro de uma transação que SEMPRE é desfeita, então a simulação usa a mesma conferência
 * da gravação e o mesmo cálculo das notas (tributacao/nota.js, somenteCalcular). Nenhuma nota é alterada.
 *   - o "antes" é calculado fora da transação, para a regra ficar travada só durante o "depois";
 *   - compara cálculo com cálculo, e não com o que está gravado na nota (que pode ter sido feito com outra regra);
 *   - itens com impostos digitados e devoluções com a nota de origem não seguem a regra e por isso não mudam;
 *   - regra do CT-e recalcula conhecimentos, e não notas (conhecimentos.js).
 */

const MAXIMO_NOTAS = 50;
const LIMITE_MS = 20000;
const SIMULTANEAS = 3;

class Desfazer extends Error {
	constructor(valor) { super('simulação desfeita'); this.valor = valor; }
}

/** Todas as tabelas da regra precisam ser InnoDB: nas outras o MySQL não desfaz a gravação. */
async function conferirTabelas(def) {
	for (const [banco, tabelas] of Object.entries(def.tabelas)) {
		const linhas = await b.consultar(`SELECT TABLE_NAME AS nome, ENGINE AS motor FROM information_schema.TABLES
			WHERE TABLE_SCHEMA = :banco AND TABLE_NAME IN (:tabelas)`, { banco: String(bancoEmpresa.banco(banco)).replace(/`/g, ''), tabelas });
		const outras = linhas.filter((l) => String(l.motor).toLowerCase() !== 'innodb').map((l) => l.nome);
		if (outras.length || !linhas.length) {
			throw new ErroBaixa(422, 'Este banco de dados não permite simular nem programar esta regra com segurança. Avise o suporte da MaestriaTech para atualizar as tabelas de regras.', { tabelas: outras });
		}
	}
}

/** Grava a regra, roda `aoGravar(resultado, tr)` e desfaz tudo. Devolve { antes, depois, extra }. */
async function ensaiar(def, codigo, dados, { req = null, filiais = null, aoGravar = async () => null } = {}) {
	await conferirTabelas(def);
	try {
		await b.emTransacao(null, async (tr) => {
			const r = await def.gravar(codigo, dados, { transaction: tr, req, filiais });
			throw new Desfazer({ ...r, extra: await aoGravar(r, tr) });
		});
	} catch (e) {
		if (e instanceof Desfazer) return e.valor;
		throw e;
	}
	throw new Error('A simulação não foi desfeita.');
}

/** Filtros da tela: período, transação e empresa (todos opcionais). */
function filtros(f = {}) {
	const erros = [];
	for (const [k, rotulo] of [['inicio', 'inicial'], ['fim', 'final']]) if (f[k] && !regras.dataValida(f[k])) erros.push(`Data ${rotulo} inválida.`);
	if (f.inicio && f.fim && f.inicio > f.fim) erros.push('A data inicial é maior que a final.');
	if (erros.length) throw new ErroBaixa(422, erros.join(' '), erros);
	return { inicio: f.inicio || null, fim: f.fim || regras.hoje(), transacao: Number(f.transacao) || 0, filial: Number(f.filial) || 0 };
}

/** As notas mais recentes que o usuário pode ver (não canceladas, com itens que a regra alcança). */
async function notasRecentes(req, def, codigo, f) {
	const { condicao } = require('../../../controllers/financeiro/faturamento_acoes');
	const PRI = b.PRI();
	const comItens = [
		def.itens !== 'S' && `EXISTS (SELECT 1 FROM ${PRI}.mvto_produtos p WHERE p.CHAVE_MVTO = nf.CODIGO AND p.TIPO = 'F')`,
		def.itens !== 'P' && `EXISTS (SELECT 1 FROM ${PRI}.mvto_servicos s WHERE s.CHAVE_MVTO = nf.CODIGO)`,
	].filter(Boolean).join(' OR ');
	return b.consultar(`SELECT nf.CODIGO codigo, COALESCE(NULLIF(nf.NUMERO_NF, 0), nf.NUMERO) numero, nf.FILIAL filial, DATE_FORMAT(nf.DATA_EMISSAO, '%Y-%m-%d') data, nf.TRANSACAO transacao, nf.CLI_FOR cli_for,
			TRIM(COALESCE(IF(nf.CLI_FOR = 'F', fo.RAZAO_SOCIAL, cl.NOME), '')) nome
		FROM ${PRI}.cad_nf nf
		LEFT JOIN ${b.PUB()}.cad_clie cl ON nf.CLI_FOR <> 'F' AND cl.CODIGO = nf.CODIGO_CLI_FOR
		LEFT JOIN ${b.PUB()}.cad_forn fo ON nf.CLI_FOR = 'F' AND fo.CODIGO = nf.CODIGO_CLI_FOR
		WHERE nf.DATA_EMISSAO <= :fim ${f.inicio ? 'AND nf.DATA_EMISSAO >= :inicio' : ''} ${f.transacao ? 'AND nf.TRANSACAO = :transacao' : ''} ${f.filial ? 'AND nf.FILIAL = :filial' : ''}
			AND nf.CANCELADA <> 'S'
			AND (${comItens}) ${codigo && def.notas ? `AND ${def.notas()}` : ''}
			${await condicao(req, 'nf')}
		ORDER BY nf.DATA_EMISSAO DESC, nf.CODIGO DESC LIMIT ${MAXIMO_NOTAS}`, { ...f, regra: codigo });
}

/** O que a regra recalcula: notas (padrão) ou conhecimentos de transporte. */
const DOCUMENTOS = {
	NF: {
		recentes: notasRecentes, comparar: regras.compararNota, soDaEmpresa: 'Foram recalculadas só as notas da empresa desta regra.', total: regras.IMPOSTOS.total,
		calcular: (nota, transaction) => require('../../fiscal/tributacao/nota').gravarTributos(nota.codigo, { transaction, somenteCalcular: true }),
	},
	CTE: {
		...conhecimentos, soDaEmpresa: 'Foram recalculados só os CT-e da empresa desta regra.', total: 'Total do CT-e',
		aviso: 'Entram só os CT-e com os impostos calculados pelas regras; os que têm impostos digitados não mudam.',
	},
};

/** Calcula as notas ou os CT-e (até `simultaneas` por vez); a que não calcula fica com null. Para no limite de tempo. */
async function calcularNotas(notas, calcular, { transaction = null, simultaneas = 1, limite = LIMITE_MS } = {}) {
	const calculos = new Map();
	const fila = [...notas];
	const fim = Date.now() + limite;
	const trabalhar = async () => {
		while (fila.length && Date.now() < fim) {
			const nota = fila.shift();
			try {
				calculos.set(nota.codigo, await calcular(nota, transaction));
			} catch (e) {
				// Nota que o cálculo recusa (dados antigos incompletos) só fica de fora; falha do banco interrompe
				if (/^Sequelize/.test(String(e.name))) throw e;
				calculos.set(nota.codigo, null);
			}
		}
	};
	await Promise.all(Array.from({ length: simultaneas }, trabalhar));
	return calculos;
}

/** Empresa da regra, quando ela é (e continua sendo) de uma só: as notas das outras não mudam. */
async function empresaDaRegra(def, codigo, normalizada) {
	const de = (r) => Number(r && r.colunas[def.porEmpresa]) || 0;
	if (!def.porEmpresa || !de(normalizada)) return 0;
	return !codigo || de(await def.bruta(codigo)) === de(normalizada) ? de(normalizada) : 0;
}

/** Documento que a regra recalcula: `documento` da definição ('CTE' ou função da regra); sem ele, notas. */
const documentoDaRegra = (def, normalizada) => (typeof def.documento === 'function' ? def.documento(normalizada) : def.documento) || 'NF';

/** Simula a regra (nova sem `codigo`). Devolve os totais, as notas que mudam e o comprovante para salvar. */
async function simular(req, def, codigo, dados, opcoes = {}, filiais = null) {
	if (!def.simula) throw new ErroBaixa(422, 'Esta regra ainda não tem simulação.');
	const normalizada = await def.normalizar(dados, { codigo, filiais });
	const f = filtros(opcoes);
	const empresa = f.filial ? 0 : await empresaDaRegra(def, codigo, normalizada);
	const documento = documentoDaRegra(def, normalizada);
	const doc = DOCUMENTOS[documento];
	const lista = await doc.recentes(req, def, codigo, { ...f, filial: f.filial || empresa }, MAXIMO_NOTAS);
	const antes = await calcularNotas(lista, doc.calcular, { simultaneas: SIMULTANEAS });
	const calculadas = lista.filter((x) => antes.get(x.codigo));
	const { extra: depois } = await ensaiar(def, codigo, dados, { req, filiais, aoGravar: (_, tr) => calcularNotas(calculadas, doc.calcular, { transaction: tr }) });

	const comparadas = calculadas.filter((x) => depois.get(x.codigo)).map((x) => ({ ...x, ...doc.comparar(antes.get(x.codigo), depois.get(x.codigo), x) }));
	const falharam = [...antes.values()].filter((v) => !v).length + [...depois.values()].filter((v) => !v).length;
	return {
		documento, notas: comparadas.length, mudaram: comparadas.filter((x) => x.mudou).length, so_dados: comparadas.filter((x) => x.so_dados).length,
		nao_calculadas: falharam, parciais: Math.max(lista.length - comparadas.length - falharam, 0), limite: MAXIMO_NOTAS,
		aviso: [def.avisoSimulacao && def.avisoSimulacao(codigo, normalizada), doc.aviso, empresa && lista.length && doc.soDaEmpresa].filter(Boolean).join(' '),
		periodo: comparadas.length ? { inicio: comparadas[comparadas.length - 1].data, fim: comparadas[0].data } : null,
		totais: regras.totalizar(comparadas).map((x) => (x.imposto === 'total' ? { ...x, rotulo: doc.total } : x)),
		lista: comparadas.filter((x) => x.mudou).map(({ codigo: c, numero, filial, data, transacao, nome, so_dados, cfops, sem_regra: semRegra = [], antes: a, depois: d, diferencas }) => ({
			codigo: c, numero, filial, data, transacao, nome, so_dados, cfops, sem_regra: semRegra, total_antes: a.total, total_depois: d.total,
			diferencas: Object.entries(diferencas).map(([k, v]) => ({ imposto: k, rotulo: regras.IMPOSTOS[k], antes: a[k], depois: d[k], diferenca: v })),
		})),
		comprovante: regras.comprovante({ usuario: req.userId, banco: bancoEmpresa.prefixo(), imposto: def.chave, codigo, dados: normalizada }),
	};
}

module.exports = { MAXIMO_NOTAS, simular, ensaiar, filtros };
