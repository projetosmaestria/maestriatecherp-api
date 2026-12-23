const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const espelho = require('../sped_fiscal/espelho');
const { serieFiscal } = require('../sped_fiscal/referencias');
const { alfanumerico } = require('../sped_fiscal/formatar');

/*
 * SPED PIS/COFINS: leitura do período (só SELECT). Um arquivo por pessoa jurídica (decisão 3): todos os estabelecimentos
 * com a mesma raiz do CNPJ (8 primeiras posições) da empresa escolhida. As notas vêm do espelho fiscal, pelas mesmas
 * consultas do SPED Fiscal (services/sped_fiscal/espelho.js), pela data de entrada ou saída.
 *
 * Devolve { matriz, estabelecimentos: [{ empresa, notas, ctes }] }; cada nota traz itens, servicos, dis (importação) e
 * NATUREZA_CREDITO e NOME_TRANSACAO (transacoes); cada serviço, a NATUREZA_CREDITO gravada nele.
 */

const PRI = bancoEmpresa.banco('principal');
const LOTE = 500;
const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const raizCnpj = (cnpj) => alfanumerico(cnpj).padStart(14, '0').slice(0, 8);

/** Estabelecimentos da mesma pessoa jurídica, a matriz (0001) primeiro. */
async function lerEstabelecimentos(filial) {
	const todas = await consultar(`SELECT FILIAL, RAZAO_SOCIAL, NOME_FANTASIA, CNPJ, INSCRICAO, ESTADO, COD_CIDADE_IBGE, CMC, SUFRAMA, CNAE, REGIME_TRIBUT,
		LUCRO, NOME_CON, CPF_CON, CRC_CON, CNPJ_CON, CEP_CON, END_CON, NUM_CON, COM_CON, BAI_CON, TEL_CON, FAX_CON, EMA_CON, COD_CIDCON_IBGE
		FROM ${PRI}.empresas ORDER BY FILIAL`, {});
	const escolhida = todas.find((e) => Number(e.FILIAL) === Number(filial));
	if (!escolhida) throw Object.assign(new Error('Empresa não encontrada ou não liberada para você.'), { tipo: 'nao_encontrado' });
	const raiz = raizCnpj(escolhida.CNPJ);
	const mesmas = todas.filter((e) => raizCnpj(e.CNPJ) === raiz);
	const ordem = (e) => alfanumerico(e.CNPJ).slice(8, 12);
	return mesmas.sort((a, b) => ordem(a).localeCompare(ordem(b)) || a.FILIAL - b.FILIAL);
}

async function lerNaturezas(filial, codigos) {
	const [transacoes, servicos] = [new Map(), new Map()];
	for (const l of await consultar(`SELECT CODIGO, NATUREZA, NATUREZA_BASE_CREDITO_SPED N FROM ${PRI}.transacoes WHERE FILIAL = :filial`, { filial })) transacoes.set(Number(l.CODIGO), l);
	for (let i = 0; i < codigos.length; i += LOTE) {
		const linhas = await consultar(`SELECT CODIGO, NATUREZA_BASE_CREDITO_SPED N FROM ${PRI}.mvto_servicos_espelho WHERE CHAVE_MVTO IN (:lote)`, { lote: codigos.slice(i, i + LOTE) });
		for (const l of linhas) servicos.set(Number(l.CODIGO), l.N);
	}
	return { transacoes, servicos };
}

async function lerEstabelecimento(empresa, dtIni, dtFin) {
	const filial = Number(empresa.FILIAL);
	const notas = await espelho.lerNotas(filial, dtIni, dtFin);
	const codigos = notas.map((x) => Number(x.CODIGO));
	const [itens, servicos, dis, ctes, naturezas] = await Promise.all([
		espelho.lerItens(codigos), espelho.lerServicos(codigos), espelho.lerDis(codigos), espelho.lerCtes(filial, dtIni, dtFin), lerNaturezas(filial, codigos),
	]);
	for (const nota of notas) {
		const c = Number(nota.CODIGO);
		nota.itens = (itens.get(c) || []).filter((it) => Number(it.PRODUTO) > 0);
		nota.servicos = (servicos.get(c) || []).filter((s) => Number(s.SERVICO) > 0);
		for (const s of nota.servicos) s.NATUREZA_CREDITO = naturezas.servicos.get(Number(s.ID_MVTO));
		nota.dis = dis.get(c) || [];
		const transacao = naturezas.transacoes.get(Number(nota.TRANSACAO)) || {};
		nota.NATUREZA_CREDITO = transacao.N;
		nota.NOME_TRANSACAO = transacao.NATUREZA;
		nota.MODELO = String(nota.MODELO ?? '').trim().toUpperCase();
		nota.SERIE_FISCAL = serieFiscal(nota);
	}
	return { empresa, notas, ctes };
}

async function ler({ filial, dtIni, dtFin }) {
	const empresas = await lerEstabelecimentos(filial);
	const estabelecimentos = [];
	for (const e of empresas) estabelecimentos.push(await lerEstabelecimento(e, dtIni, dtFin)); // uma empresa por vez: cada uma já usa várias conexões
	return { matriz: empresas[0], estabelecimentos };
}

module.exports = { ler, lerEstabelecimentos, raizCnpj };
