const { QueryTypes } = require('sequelize');
const publico = require('../../../databases/sq_publico');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { literalLike } = require('../../../utils/listagem_sql');
const { ErroArquivo, UFS, ler, dataISO, chaveDo, mesmosPercentuais } = require('./leitor');

/*
 * Tabela IBPT (SAX desktop: Configuração > Importação de Dados > Importação Planilha IBPT): percentuais aproximados dos
 * tributos por NCM, NBS e serviço (publico.ibpt), usados nas notas (Lei 12.741). O desktop apaga registro a registro e
 * grava sem transação; aqui a troca é uma transação só: se falhar, a tabela anterior continua valendo.
 *
 * O desktop consulta por código e EX, sem UF: a base guarda a tabela de uma UF por vez. UF, versão e vigência ficam em
 * publico.ibpt_importacao (scripts_banco/script_tabela_ibpt.sql). PRIMEIRO_ID é o menor ID gravado na importação: se
 * mudou, a tabela foi trocada fora do SAX Web e a vigência registrada não vale mais.
 */

const PRINCIPAL = bancoEmpresa.banco('principal');
const LOTE = 1000;
const REDUCAO = 0.8; // abaixo de 80% dos itens atuais de um tipo, pede confirmação
const DIAS_AVISO = 15;
const TIPOS = { 0: 'NCM', 1: 'NBS', 2: 'Serviço (LC 116)' };
const SITUACOES = {
	VIGENTE: 'Vigente', A_VENCER: 'Perto de vencer', FUTURA: 'Ainda não começou', VENCIDA: 'Vencida', SEM_VIGENCIA: 'Sem vigência informada',
	SEM_REGISTRO: 'Vigência desconhecida', VAZIA: 'Tabela vazia',
};

class ErroIbpt extends Error {
	constructor(status, mensagem, dados = {}) { super(mensagem); this.status = status; this.dados = dados; }
}

const consultar = (sql, replacements = {}, transaction = undefined) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const semTabela = (erro) => (erro && (erro.original || erro).errno) === 1146;

// Código com os zeros à esquerda: 8 dígitos no NCM, 9 na NBS e 4 no serviço
const CODIGO = "LPAD(i.CODIGO, CASE i.TABELA WHEN 0 THEN 8 WHEN 1 THEN 9 ELSE 4 END, '0')";
const TOTAL_NACIONAL = 'ROUND(COALESCE(i.ALIQNAC, 0) + COALESCE(i.ALIQUOTAESTADUAL, 0) + COALESCE(i.ALIQUOTAMUNICIPAL, 0), 2)';
const TOTAL_IMPORTADO = 'ROUND(COALESCE(i.ALIQIMP, 0) + COALESCE(i.ALIQUOTAESTADUAL, 0) + COALESCE(i.ALIQUOTAMUNICIPAL, 0), 2)';
const ORDENACOES = {
	codigo: CODIGO, ex: 'i.EX', tipo: 'i.TABELA', descricao: 'i.DESCRICAO', nacional: 'i.ALIQNAC', importado: 'i.ALIQIMP',
	estadual: 'i.ALIQUOTAESTADUAL', municipal: 'i.ALIQUOTAMUNICIPAL', total_nacional: TOTAL_NACIONAL, total_importado: TOTAL_IMPORTADO,
};

function condicoes(q) {
	const where = ['1 = 1'];
	const valores = {};
	if (['0', '1', '2'].includes(String(q.tipo ?? ''))) { where.push('i.TABELA = :tipo'); valores.tipo = Number(q.tipo); }
	const texto = String(q.texto || '').trim().slice(0, 100);
	if (texto) {
		const digitos = /^[\d.\s-]+$/.test(texto) ? texto.replace(/\D/g, '') : '';
		where.push(digitos ? `(${CODIGO} LIKE :codigo OR i.DESCRICAO LIKE :texto)` : 'i.DESCRICAO LIKE :texto');
		if (digitos) valores.codigo = `${digitos}%`;
		valores.texto = `%${literalLike(texto)}%`;
	}
	return { sql: where.join(' AND '), valores };
}

async function listar(q, listagem) {
	const filtro = condicoes(q);
	const valores = { ...filtro.valores, ...listagem.valores };
	const where = `WHERE ${filtro.sql}${listagem.condicao}`;
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ibpt i ${where}`, valores);
	if (q.somente_total === '1') return { total: Number(total) };
	const data = await consultar(`SELECT i.ID id, ${CODIGO} codigo, i.EX ex, i.TABELA tipo, TRIM(COALESCE(i.DESCRICAO, '')) descricao, i.ALIQNAC nacional,
			i.ALIQIMP importado, i.ALIQUOTAESTADUAL estadual, i.ALIQUOTAMUNICIPAL municipal, ${TOTAL_NACIONAL} total_nacional, ${TOTAL_IMPORTADO} total_importado${listagem.extras}
		FROM ibpt i ${where} ORDER BY ${listagem.ordem} LIMIT :limite OFFSET :inicio_pagina`, { ...valores, limite: listagem.limit, inicio_pagina: listagem.offset });
	return { total: Number(total), data };
}

/** Importações feitas no SAX Web, da mais recente para a mais antiga. Base sem o script: nenhuma. */
async function importacoes(limite = 20) {
	try {
		return await consultar(`SELECT m.ID id, m.UF uf, m.VERSAO versao, DATE_FORMAT(m.VIGENCIA_INICIO, '%Y-%m-%d') vigencia_inicio, DATE_FORMAT(m.VIGENCIA_FIM, '%Y-%m-%d') vigencia_fim,
				m.FONTE fonte, m.ARQUIVO arquivo, m.FORMATO formato, m.QTD_NCM ncm, m.QTD_NBS nbs, m.QTD_SERVICOS servicos, m.PRIMEIRO_ID primeiro_id,
				DATE_FORMAT(m.DATA_IMPORTACAO, '%Y-%m-%d %H:%i:%s') data, COALESCE(NULLIF(TRIM(u.NOME), ''), NULLIF(TRIM(u.APELIDO), ''), CONCAT('Colaborador ', m.USUARIO_ID)) usuario,
				DATEDIFF(m.VIGENCIA_FIM, CURDATE()) dias, DATEDIFF(m.VIGENCIA_INICIO, CURDATE()) dias_inicio
			FROM ibpt_importacao m LEFT JOIN cad_vend u ON u.CODIGO = m.USUARIO_ID ORDER BY m.ID DESC LIMIT :limite`, { limite });
	} catch (erro) {
		if (semTabela(erro)) return [];
		throw erro;
	}
}

const numeros = (l) => Object.fromEntries([0, 1, 2].map((t) => [t, Number((l.find((x) => Number(x.tipo) === t) || {}).qtd) || 0]));
const porTipo = async () => numeros(await consultar('SELECT TABELA tipo, COUNT(*) qtd FROM ibpt GROUP BY TABELA'));

function classificar(total, ultima) {
	if (!total) return 'VAZIA';
	if (!ultima) return 'SEM_REGISTRO';
	if (ultima.dias === null) return 'SEM_VIGENCIA';
	if (ultima.dias < 0) return 'VENCIDA';
	if (ultima.dias_inicio > 0) return 'FUTURA';
	return ultima.dias <= DIAS_AVISO ? 'A_VENCER' : 'VIGENTE';
}

/** Situação da tabela que está valendo: quantidades, última importação e vigência. */
async function situacao() {
	const [quantidades, [{ primeiro }], [ultima]] = await Promise.all([porTipo(), consultar('SELECT MIN(ID) primeiro FROM ibpt'), importacoes(1)]);
	const total = quantidades[0] + quantidades[1] + quantidades[2];
	// Trocada pelo desktop depois da última importação do SAX Web: a vigência registrada é de outra tabela
	const trocada = !!(ultima && total && Number(ultima.primeiro_id) !== Number(primeiro));
	const atual = ultima && !trocada ? ultima : null;
	const chave = classificar(total, atual);
	return { situacao: chave, situacao_texto: SITUACOES[chave], trocada_fora: trocada, total, ncm: quantidades[0], nbs: quantidades[1], servicos: quantidades[2], importacao: atual };
}

/** UFs das empresas ativas, para avisar quando a tabela é de outro estado. */
async function ufsDasEmpresas() {
	const linhas = await consultar(`SELECT DISTINCT UPPER(TRIM(ESTADO)) uf FROM ${PRINCIPAL}.empresas WHERE COALESCE(ATIVO, 'S') <> 'N'`);
	return linhas.map((l) => l.uf).filter((uf) => UFS.includes(uf)).sort();
}

const itensAtuais = () => consultar('SELECT TABELA tabela, CODIGO codigo, EX ex, ALIQNAC nacional, ALIQIMP importado, ALIQUOTAESTADUAL estadual, ALIQUOTAMUNICIPAL municipal FROM ibpt');

/** UF e vigência: valem as do arquivo; o que ele não traz vem da tela. */
function completar(arquivo, corpo) {
	const erros = [];
	const uf = arquivo.uf || String(corpo.uf || '').trim().toUpperCase();
	if (uf && !UFS.includes(uf)) erros.push('Escolha uma UF válida.');
	const data = (campo, nome) => {
		if (arquivo[campo] || !corpo[campo]) return arquivo[campo] || null;
		const iso = dataISO(corpo[campo]);
		if (!iso) erros.push(`${nome} inválido.`);
		return iso;
	};
	const inicio = data('vigencia_inicio', 'Início da vigência');
	const fim = data('vigencia_fim', 'Fim da vigência');
	if (inicio && fim && inicio > fim) erros.push('O fim da vigência é anterior ao início.');
	return { dados: { ...arquivo, uf, vigencia_inicio: inicio, vigencia_fim: fim }, erros };
}

// Hora do servidor da API, como no log de alterações: o relógio do banco pode estar em outro fuso
const agora = () => new Date().toLocaleString('sv-SE');
const hoje = () => new Date().toLocaleDateString('sv-SE');
const dataBr = (iso) => iso.split('-').reverse().join('/');

function comparar(novos, atuais) {
	const antes = new Map(atuais.map((i) => [chaveDo(i), i]));
	const r = { incluidos: 0, alterados: 0, iguais: 0, retirados: 0 };
	novos.forEach((i) => {
		const a = antes.get(chaveDo(i));
		if (!a) r.incluidos += 1;
		else if (mesmosPercentuais(a, i)) r.iguais += 1;
		else r.alterados += 1;
		antes.delete(chaveDo(i));
	});
	r.retirados = antes.size;
	return r;
}

const contar = (itens) => numeros([0, 1, 2].map((tipo) => ({ tipo, qtd: itens.filter((i) => Number(i.tabela) === tipo).length })));

function reducoes(novas, atuais) {
	return [0, 1, 2].filter((t) => atuais[t] && novas[t] < atuais[t] * REDUCAO)
		.map((t) => `${TIPOS[t]}: a tabela atual tem ${atuais[t].toLocaleString('pt-BR')} e o arquivo ${novas[t] ? `só ${novas[t].toLocaleString('pt-BR')}` : 'nenhum'}.`);
}

async function analisar(corpo) {
	const { dados, erros } = completar(ler(corpo), corpo);
	const [atuais, ufs] = await Promise.all([itensAtuais(), ufsDasEmpresas()]);
	const [novas, antigas] = [contar(dados.itens), contar(atuais)];
	const avisos = [];
	if (dados.vigencia_fim && dados.vigencia_fim < hoje()) avisos.push(`Esta tabela já venceu em ${dataBr(dados.vigencia_fim)}. Baixe a versão atual no site do IBPT.`);
	if (dados.vigencia_inicio && dados.vigencia_inicio > hoje()) avisos.push(`A vigência só começa em ${dataBr(dados.vigencia_inicio)}, mas a tabela passa a valer assim que for importada.`);
	if (dados.uf && ufs.length && !ufs.includes(dados.uf)) avisos.push(`A tabela é de ${dados.uf} e as empresas ativas são de ${ufs.join(', ')}.`);
	if (dados.uf && ufs.includes(dados.uf) && ufs.length > 1) avisos.push(`Há empresas em ${ufs.join(', ')}: a tabela de ${dados.uf} vale para todas.`);
	return { dados, erros, avisos, reducoes: reducoes(novas, antigas), quantidades: novas, antes: antigas, comparacao: comparar(dados.itens, atuais), ufs };
}

/** Prévia: nada é gravado. */
async function conferir(corpo) {
	const a = await analisar(corpo);
	const { itens, ...arquivo } = a.dados;
	return {
		...arquivo, erros: a.erros, avisos: a.avisos, reducoes: a.reducoes, total: itens.length, comparacao: a.comparacao, ufs_empresas: a.ufs,
		tipos: [0, 1, 2].map((t) => ({ tipo: t, nome: TIPOS[t], atual: a.antes[t], novo: a.quantidades[t] })),
	};
}

// A coluna é latin1 (cp1252 no MySQL): caractere de fora viraria erro nas bases em modo estrito
const latin = (t) => t.replace(/[^\u0000-\u00ff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026\u20ac\u2122]/g, '?');

async function gravarItens(itens, transaction) {
	for (let i = 0; i < itens.length; i += LOTE) {
		const lote = itens.slice(i, i + LOTE);
		await publico.query(`INSERT INTO ibpt (CODIGO, EX, TABELA, DESCRICAO, ALIQNAC, ALIQIMP, ALIQUOTAESTADUAL, ALIQUOTAMUNICIPAL) VALUES ${lote.map(() => '(?,?,?,?,?,?,?,?)').join(',')}`, {
			replacements: lote.flatMap((x) => [x.codigo, x.ex, x.tabela, latin(x.descricao), x.nacional, x.importado, x.estadual, x.municipal]), transaction,
		});
	}
}

/** Troca a tabela inteira pelo arquivo. Devolve { id, antes, depois, total } para a auditoria e a mensagem. */
async function importar(corpo, usuario) {
	const a = await analisar(corpo);
	const erros = [...a.erros];
	if (!a.dados.uf) erros.push('Escolha a UF da tabela.');
	if (!a.dados.vigencia_fim) erros.push('Informe até quando a tabela vale (fim da vigência).');
	if (erros.length) throw new ErroIbpt(422, erros.join(' '), { erros });
	if (a.reducoes.length && corpo.confirmar_reducao !== 'S') {
		throw new ErroIbpt(409, `O arquivo tem bem menos itens que a tabela atual. ${a.reducoes.join(' ')} Confirme para trocar assim mesmo.`, { codigo: 'reducao', reducoes: a.reducoes });
	}
	const anterior = await situacao();
	const { dados, quantidades: q } = a;
	const id = await publico.transaction(async (transaction) => {
		// Primeiro o registro: numa base sem o script nada é apagado
		let novo;
		try {
			[novo] = await publico.query(`INSERT INTO ibpt_importacao (UF, VERSAO, VIGENCIA_INICIO, VIGENCIA_FIM, CHAVE, FONTE, ARQUIVO, FORMATO, QTD_NCM, QTD_NBS, QTD_SERVICOS, USUARIO_ID, DATA_IMPORTACAO)
				VALUES (:uf, :versao, :vigencia_inicio, :vigencia_fim, :chave, :fonte, :nome, :formato, :ncm, :nbs, :servicos, :usuario, :agora)`, {
				replacements: { agora: agora(),
					uf: dados.uf, versao: dados.versao || null, vigencia_inicio: dados.vigencia_inicio, vigencia_fim: dados.vigencia_fim, chave: dados.chave || null,
					fonte: dados.fonte || null, nome: dados.nome, formato: dados.formato, ncm: q[0], nbs: q[1], servicos: q[2], usuario: Number(usuario) || null,
				}, type: QueryTypes.INSERT, transaction,
			});
		} catch (erro) {
			if (semTabela(erro)) throw new ErroIbpt(409, 'O banco desta empresa ainda não tem a atualização da Tabela IBPT. Atualize o MaestriaTech desktop ou avise o suporte.');
			throw erro;
		}
		await publico.query('DELETE FROM ibpt', { transaction });
		await gravarItens(dados.itens, transaction);
		await publico.query('UPDATE ibpt_importacao SET PRIMEIRO_ID = (SELECT MIN(ID) FROM ibpt) WHERE ID = :novo', { replacements: { novo }, transaction });
		return novo;
	});
	const resumo = (s) => ({ uf: s.uf || '', versao: s.versao || '', vigencia_inicio: s.vigencia_inicio || '', vigencia_fim: s.vigencia_fim || '', arquivo: s.arquivo || '' });
	return {
		id, total: dados.itens.length,
		antes: { ...resumo(anterior.importacao || {}), ncm: anterior.ncm, nbs: anterior.nbs, servicos: anterior.servicos },
		depois: { ...resumo({ ...dados, arquivo: dados.nome }), ncm: q[0], nbs: q[1], servicos: q[2] },
	};
}

module.exports = { ErroIbpt, ErroArquivo, TIPOS, SITUACOES, UFS, ORDENACOES, CODIGO, TOTAL_NACIONAL, TOTAL_IMPORTADO, listar, importacoes, situacao, conferir, importar };
