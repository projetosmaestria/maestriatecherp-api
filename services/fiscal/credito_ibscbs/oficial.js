const crypto = require('crypto');
const b = require('../dfe/banco');
const { exigir, ErroCredito, PRI } = require('./estrutura');
const arquivos = require('./arquivos');
const sincronizacao = require('./sincronizacao');

/* Grava os créditos informados pela Receita (CBS) e pelo Comitê Gestor (IBS), ligados às notas do SAX pela chave. */

const CAMPOS = {
	PERIODO: 'periodo', ORIGEM: 'origem', LANCAMENTO: 'lancamento', HISTORICO: 'historico', REGISTRO: 'registro', ATUALIZACAO: 'atualizacao', EXCEDENTE: 'excedente', APURADO: 'apurado', INAPROPRIAVEL: 'inapropriavel',
	SUSPENSO: 'suspenso', PRESCRITO: 'prescrito', A_APROPRIAR: 'aApropriar', APROPRIADO: 'apropriado', INUTILIZAVEL: 'inutilizavel', UTILIZADO: 'utilizado', RESTABELECIDO: 'restabelecido', SALDO: 'saldo', PEDIDO_RESSARCIMENTO: 'pedidoRessarcimento',
};
const CHAVE = ['PERIODO', 'ORIGEM', 'LANCAMENTO'];
const LOTE = 200;

const dia = (t) => (t ? t.slice(0, 10) : null);
const somarDias = (data, n) => { const d = new Date(`${data}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/**
 * registros → { documentos, novosNaLista }. CBS: a posição mais recente substitui a anterior (nunca por uma
 * mais antiga). IBS: cada lançamento é definitivo, então o repetido é ignorado.
 */
async function gravar(base, tributo, registros, consultaId) {
	const chaves = [...new Set(registros.map((r) => r.chave))];
	await sincronizacao.lerPorChaves(base, chaves);
	let novosNaLista = 0;
	await b.emTransacao(null, async (t) => {
		const ids = new Map();
		const buscarIds = async (lista) => (await b.consultar(`SELECT ID, CHAVE FROM ${PRI}.credito_ibscbs_documento WHERE CNPJ_BASE = :base AND CHAVE IN (:lista)`, { base, lista }, t)).forEach((l) => ids.set(l.CHAVE, Number(l.ID)));
		for (let i = 0; i < chaves.length; i += LOTE) {
			const lista = chaves.slice(i, i + LOTE);
			await buscarIds(lista);
			const faltam = lista.filter((c) => !ids.has(c)).map((c) => registros.find((r) => r.chave === c));
			if (!faltam.length) continue;
			const valores = { base };
			const sql = faltam.map((r, k) => {
				Object.assign(valores, { [`c${k}`]: r.chave, [`m${k}`]: r.modelo, [`n${k}`]: r.numero, [`s${k}`]: r.serie, [`d${k}`]: r.emitenteDoc, [`e${k}`]: dia(r.emissao) });
				return `(:base, :c${k}, :m${k}, :n${k}, :s${k}, :d${k}, :e${k})`;
			});
			novosNaLista += await b.executar(`INSERT IGNORE INTO ${PRI}.credito_ibscbs_documento (CNPJ_BASE, CHAVE, MODELO, NUMERO, SERIE, EMITENTE_DOC, EMISSAO) VALUES ${sql.join(', ')}`, valores, t);
			await buscarIds(faltam.map((r) => r.chave));
		}
		const colunas = Object.keys(CAMPOS);
		const maisNovo = '(ATUALIZACAO IS NULL OR VALUES(ATUALIZACAO) >= ATUALIZACAO)';
		// ATUALIZACAO por último: as outras colunas comparam com o valor gravado antes
		const troca = [...colunas.filter((c) => !CHAVE.includes(c) && c !== 'ATUALIZACAO'), 'CONSULTA_ID', 'ATUALIZACAO'].map((c) => `${c} = IF(${maisNovo}, VALUES(${c}), ${c})`).join(', ');
		for (let i = 0; i < registros.length; i += LOTE) {
			const valores = { tributo, consulta: consultaId };
			const sql = registros.slice(i, i + LOTE).map((r, k) => {
				valores[`doc${k}`] = ids.get(r.chave);
				return `(:doc${k}, :tributo, :consulta, ${colunas.map((c) => { valores[`${c}_${k}`] = r[CAMPOS[c]]; return `:${c}_${k}`; }).join(', ')})`;
			});
			await b.executar(`INSERT ${tributo === 'IBS' ? 'IGNORE ' : ''}INTO ${PRI}.credito_ibscbs_oficial (DOCUMENTO_ID, TRIBUTO, CONSULTA_ID, ${colunas.join(', ')}) VALUES ${sql.join(', ')}
				${tributo === 'IBS' ? '' : `ON DUPLICATE KEY UPDATE ${troca}`}`, valores, t);
		}
		// Sem o nome no arquivo: usa o do cadastro de fornecedores
		await completarNomes(base, t);
	});
	return { documentos: chaves.length, novosNaLista };
}

async function completarNomes(base, t) {
	const { PUB } = require('./estrutura');
	const linhas = await b.consultar(`SELECT DISTINCT EMITENTE_DOC doc FROM ${PRI}.credito_ibscbs_documento WHERE CNPJ_BASE = :base AND NOTA IS NULL AND EMITENTE_NOME = '' AND EMITENTE_DOC <> ''`, { base }, t);
	if (!linhas.length) return;
	const formatado = (d) => d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
	const docs = linhas.map((l) => l.doc);
	const fornecedores = await b.consultar(`SELECT CNPJ, TRIM(RAZAO_SOCIAL) nome FROM ${PUB}.cad_forn WHERE CNPJ IN (:docs)`, { docs: [...docs, ...docs.map(formatado)] }, t);
	for (const f of fornecedores) {
		await b.executar(`UPDATE ${PRI}.credito_ibscbs_documento SET EMITENTE_NOME = :nome WHERE CNPJ_BASE = :base AND NOTA IS NULL AND EMITENTE_NOME = '' AND EMITENTE_DOC = :doc`,
			{ nome: String(f.nome || '').slice(0, 150), base, doc: String(f.CNPJ).replace(/\D/g, '') }, t);
	}
}

/** Importa o arquivo do IBS (.json ou .zip do portal do Comitê Gestor). */
async function importarIbs({ base, nome, conteudo, usuario }) {
	await exigir();
	const hash = crypto.createHash('sha256').update(conteudo).digest('hex');
	const [igual] = await b.consultar(`SELECT DATE_FORMAT(CONCLUIDA_EM, '%d/%m/%Y') em FROM ${PRI}.credito_ibscbs_consulta WHERE CNPJ_BASE = :base AND TRIBUTO = 'IBS' AND SITUACAO = 'CONCLUIDA' AND ARQUIVO_HASH = :hash LIMIT 1`, { base, hash });
	if (igual) throw new ErroCredito(409, `Este arquivo já foi importado em ${igual.em}.`);
	const lidos = arquivos.abrir(conteudo, nome).map((a) => arquivos.lerIbs(a.conteudo, base));
	const registros = lidos.flatMap((l) => l.registros);
	const ignoradas = lidos.reduce((s, l) => s + l.ignoradas, 0);
	if (!registros.length) throw new ErroCredito(422, ignoradas ? 'Nenhuma compra desta empresa no arquivo. Confira se ele é do CNPJ escolhido e se tem as operações em que a empresa é a adquirente.' : 'O arquivo não tem nenhum crédito.');
	const menor = (l) => l.filter(Boolean).sort()[0] || null;
	const maior = (l) => l.filter(Boolean).sort().pop() || null;
	const id = await b.inserir(`INSERT INTO ${PRI}.credito_ibscbs_consulta (CNPJ_BASE, TRIBUTO, TIPO, SITUACAO, SOLICITADA_EM, GERADO_EM, ARQUIVO_NOME, ARQUIVO_HASH, USUARIO_ID)
		VALUES (:base, 'IBS', 'ARQUIVO', 'EM_PROCESSAMENTO', NOW(), :gerado, :nome, :hash, :usuario)`, { base, gerado: maior(lidos.map((l) => l.geradoEm)), nome: String(nome || '').slice(0, 150), hash, usuario: Number(usuario) || null });
	try {
		const r = await gravar(base, 'IBS', registros, id);
		await b.executar(`UPDATE ${PRI}.credito_ibscbs_consulta SET SITUACAO = 'CONCLUIDA', CONCLUIDA_EM = NOW(), DOCUMENTOS = :n, COBRE_DE = :de, COBRE_ATE = :ate WHERE ID = :id`,
			{ n: r.documentos, de: dia(menor(lidos.map((l) => l.de))), ate: dia(maior(lidos.map((l) => l.ate))), id });
		return { ...r, ignoradas, id };
	} catch (e) {
		await b.executar(`UPDATE ${PRI}.credito_ibscbs_consulta SET SITUACAO = 'ERRO', MENSAGEM = 'Falha ao gravar os créditos do arquivo.' WHERE ID = :id`, { id });
		throw e;
	}
}

module.exports = { gravar, importarIbs, somarDias, dia };
