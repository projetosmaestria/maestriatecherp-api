const crypto = require('crypto');
const { b, T, ErroCobranca, ehArquivo, nomeCanal, layoutDe, n, digitos } = require('./comum');
const convenios = require('./convenio');
const eventos = require('./eventos');
const bancos = require('./bancos');

/*
 * Retorno CNAB (240 ou 400) da cobrança registrada: o usuário envia o arquivo do banco; o SAX Web identifica o layout
 * pelo header e o convênio (banco +
 * código do beneficiário, ou o tipo de recebimento escolhido), recusa arquivo já importado (hash único por convênio),
 * lê as ocorrências pelo perfil do banco e grava cada uma como evento (chave única: a mesma ocorrência não é aplicada
 * duas vezes, nem quando vier de novo em outro arquivo), e aplica tudo pelo mesmo processador de eventos da API.
 */

const MAX_BYTES = 5 * 1024 * 1024;

/**
 * Banco e layout do arquivo pelo header: CNAB 400 começa com "02RETORNO" (banco nas posições 77–79); CNAB 240 tem o
 * banco em 1–3 e "0" na posição 8. Remessa enviada por engano é recusada com essa explicação.
 */
function arquivoDe(texto) {
	const l = String(texto || '').replace(/^﻿/, '').split(/\r?\n/)[0] || '';
	if (/^01REMESSA/i.test(l)) throw new ErroCobranca(422, 'O arquivo é uma remessa, não um retorno.');
	if (/^02RETORNO/i.test(l)) return { banco: l.slice(76, 79), canal: 'CNAB400' };
	if (l.length < 200) throw new ErroCobranca(422, 'O arquivo não é um retorno de cobrança CNAB 240 ou CNAB 400.');
	if (l.charAt(7) !== '0') throw new ErroCobranca(422, 'A primeira linha do arquivo não é o header de um retorno CNAB 240 ou CNAB 400.');
	return { banco: l.slice(0, 3), canal: 'CNAB240' };
}

/** Convênio do arquivo: o tipo escolhido pelo usuário ou o único convênio ativo do mesmo layout, banco e beneficiário. */
async function convenioDoArquivo({ banco, canal }, lido, tipo) {
	if (tipo) {
		const c = await convenios.ler(tipo);
		if (!c.configurado || !ehArquivo(c.canal)) throw new ErroCobranca(422, 'O tipo de recebimento escolhido não tem cobrança registrada por arquivo de remessa.');
		if (c.banco !== banco) throw new ErroCobranca(422, `O arquivo é do banco ${banco} e o tipo de recebimento é do banco ${c.banco}.`);
		if (c.canal !== canal) throw new ErroCobranca(422, `O arquivo é ${nomeCanal(canal)} e o tipo de recebimento usa ${nomeCanal(c.canal)}.`);
		return c;
	}
	const ativos = (await convenios.ativos()).filter((c) => c.canal === canal && c.banco === banco);
	const doBeneficiario = ativos.filter((c) => !lido.beneficiario || digitos(c.numero_cliente).replace(/^0+/, '') === digitos(lido.beneficiario).replace(/^0+/, ''));
	const lista = doBeneficiario.length ? doBeneficiario : ativos;
	if (!lista.length) throw new ErroCobranca(422, `Nenhum tipo de recebimento com cobrança registrada por remessa ${nomeCanal(canal)} no banco ${banco}${lido.beneficiario ? ` e beneficiário ${lido.beneficiario}` : ''}.`);
	if (lista.length > 1) throw new ErroCobranca(422, 'Mais de um tipo de recebimento usa este banco e beneficiário: escolha o tipo de recebimento do arquivo.', { escolherTipo: true, tipos: lista.map((c) => ({ codigo: c.tipo, nome: c.tipo_nome })) });
	return lista[0];
}

/**
 * Importa o retorno. { conteudo (texto), nome, tipo (opcional) } → resumo
 * { id, convenio, tipo, nsa, ocorrencias, novas, baixados, confirmados, rejeitados, ignorados, erros, valorPago, porOcorrencia }
 */
async function importar({ conteudo, nome = '', tipo = 0 }, usuario) {
	const textoArq = String(conteudo || '');
	if (!textoArq.trim()) throw new ErroCobranca(422, 'Envie o arquivo de retorno do banco.');
	if (Buffer.byteLength(textoArq) > MAX_BYTES) throw new ErroCobranca(422, 'Arquivo de retorno grande demais (máximo 5 MB).');
	const arq = arquivoDe(textoArq);
	const perfil = bancos.perfil(arq.banco);
	const layout = layoutDe(perfil, arq.canal);
	if (!layout) throw new ErroCobranca(422, `O ${perfil.nome} ainda não tem retorno ${nomeCanal(arq.canal)} no MaestriaTech.`);
	let lido;
	try {
		lido = layout.lerRetorno(textoArq);
	} catch (e) {
		throw new ErroCobranca(422, `Não foi possível ler o retorno do ${perfil.nome}: ${e.message}`);
	}
	const conv = await convenioDoArquivo(arq, lido, n(tipo));
	const normalizado = textoArq.replace(/\r\n/g, '\n').trim();
	const hash = crypto.createHash('sha256').update(normalizado).digest('hex');
	const [ja] = await b.consultar(`SELECT ID, IMPORTADO_EM FROM ${T.retorno()} WHERE CONVENIO_ID = :c AND HASH = :h`, { c: conv.id, h: hash });
	if (ja) throw new ErroCobranca(409, `Este arquivo de retorno já foi importado em ${String(ja.IMPORTADO_EM).slice(0, 16)}.`, { retornoId: ja.ID });

	const ocorrencias = lido.ocorrencias || [];
	const valorPago = Math.round(ocorrencias.filter((o) => o.tipo === 'LIQUIDACAO').reduce((s, o) => s + (Number(o.valorPago) || 0), 0) * 100) / 100;
	const porOcorrencia = {};
	for (const o of ocorrencias) porOcorrencia[`${o.ocorrencia} ${o.descricao || o.tipo}`] = (porOcorrencia[`${o.ocorrencia} ${o.descricao || o.tipo}`] || 0) + 1;
	const retornoId = await b.inserir(`INSERT INTO ${T.retorno()} (CONVENIO_ID, NOME_ARQUIVO, HASH, NSA, DATA_GERACAO, QTD_OCORRENCIAS, VALOR_PAGO, RESUMO, CONTEUDO, IMPORTADO_EM, IMPORTADO_POR)
		VALUES (:c, :nome, :h, :nsa, :dg, :q, :vp, :res, :cont, NOW(), :u)`, {
		c: conv.id, nome: String(nome || '').slice(0, 120), h: hash, nsa: n(lido.nsa), dg: lido.dataGeracao || null, q: ocorrencias.length, vp: valorPago,
		res: JSON.stringify(porOcorrencia), cont: textoArq, u: n(usuario),
	});
	let novas = 0;
	for (const o of ocorrencias) {
		if (!o.chave) continue;
		const id = await eventos.gravar(conv, { ...o, canal: o.tipo === 'LIQUIDACAO' || o.tipo === 'BAIXA' ? o.canal : '' }, 'RETORNO', { ocorrencia: o.ocorrencia, motivos: o.motivos, descricao: o.descricao, seuNumero: o.seuNumero, vencimento: o.vencimento, valorTitulo: o.valorTitulo },
			null, { retornoId, ocorrencia: o.ocorrencia, motivos: o.motivos || [] });
		if (id) novas += 1;
	}
	const p = await eventos.processar(conv, perfil, { retornoId });
	await b.executar(`UPDATE ${T.retorno()} SET QTD_BAIXADOS = :bx, QTD_REJEITADOS = :rj, QTD_IGNORADOS = :ig WHERE ID = :id`,
		{ bx: p.baixados, rj: p.rejeitados, ig: p.ignorados + p.erros, id: retornoId });
	return {
		id: retornoId, convenio: conv.id, tipo: conv.tipo, tipo_nome: conv.tipo_nome, banco: perfil.nome, nsa: n(lido.nsa), teste: !!lido.teste,
		ocorrencias: ocorrencias.length, novas, repetidas: ocorrencias.length - novas, baixados: p.baixados, confirmados: p.confirmados,
		rejeitados: p.rejeitados, ignorados: p.ignorados, erros: p.erros, valorPago, porOcorrencia,
	};
}

/** Ocorrências de um retorno importado, com o que aconteceu em cada uma. */
async function detalhe(id) {
	const [r] = await b.consultar(`SELECT ID AS id, CONVENIO_ID AS convenio, NOME_ARQUIVO AS nome, NSA AS nsa, DATA_GERACAO AS data_geracao, QTD_OCORRENCIAS AS ocorrencias,
		QTD_BAIXADOS AS baixados, QTD_REJEITADOS AS rejeitados, QTD_IGNORADOS AS ignorados, VALOR_PAGO AS valor_pago, RESUMO AS resumo, IMPORTADO_EM AS importado_em,
		IMPORTADO_POR AS importado_por FROM ${T.retorno()} WHERE ID = :id`, { id: n(id) });
	if (!r) throw new ErroCobranca(404, 'Retorno não encontrado.');
	const itens = await b.consultar(`SELECT E.ID AS id, E.OCORRENCIA AS ocorrencia, E.TIPO AS tipo, E.MOTIVOS AS motivos, E.CANAL AS canal, E.DADOS AS dados, E.NOSSO_NUMERO AS nosso_numero,
			E.DATA_OCORRENCIA AS data, E.DATA_CREDITO AS data_credito, E.VALOR_PAGO AS valor_pago, E.VALOR_JUROS AS juros, E.VALOR_DESCONTO AS desconto,
			E.VALOR_TARIFA AS tarifa, E.SITUACAO AS situacao, E.MENSAGEM AS mensagem, E.CONTA_RECEBER_ID AS titulo, TRIM(R.DOCUMENTO) AS documento
		FROM ${T.evento()} E LEFT JOIN ${T.receber()} R ON R.CODIGO = E.CONTA_RECEBER_ID WHERE E.RETORNO_ID = :id ORDER BY E.ID`, { id: r.id });
	const descr = (x) => { try { return JSON.parse(x.dados || '{}').descricao || x.canal; } catch (e) { return x.canal; } };
	return { ...r, resumo: r.resumo ? JSON.parse(r.resumo) : {}, itens: itens.map(({ dados, ...x }) => ({ ...x, descricao: descr({ dados, canal: x.canal }) })) };
}

module.exports = { importar, detalhe, arquivoDe };
