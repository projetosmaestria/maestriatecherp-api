const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { ErroSerie, ler: lerSerie } = require('./serie_cadastro');
const parametros = require('../fiscal/sysnf/parametros');
const { requisitar, chamadaPermitida } = require('../fiscal/sysnf/cliente');
const { ErroDocumento, traduzir } = require('../fiscal/sysnf/erros');

/*
 * Cadastros > Séries > Inutilizar numeração (SAX desktop: VENDAS/NumInutilizadas.pas e NFe.pas, Inutilizacao), pelo SysNF.
 * Só NF-e (55) e NFC-e (65); CT-e e NFCom continuam no desktop.
 *
 * Números livres: os que ficaram entre o primeiro e o último número da série, sem faturamento e sem inutilização no ambiente
 * da empresa (param_nfe.AMBIENTE). Diferente do desktop:
 *   - dá para inutilizar só uma parte da faixa livre;
 *   - outra série própria do mesmo CNPJ, modelo e número é a mesma numeração para a SEFAZ: as notas e as inutilizações dela
 *     também contam (no desktop, o número usado na outra série aparecia como livre);
 *   - a faixa é conferida de novo na hora do envio.
 * Só grava em num_inut_serie com a SEFAZ homologando (cStat 102). Não existe desfazer.
 */
const DOCUMENTO = { 55: { chave: 'nfe', nome: 'NF-e' }, 65: { chave: 'nfce', nome: 'NFC-e' } };
const LIMITE_POR_PEDIDO = 10000; // a SEFAZ recusa pedido com mais números (cStat 201)
const LIMITE_LISTA = 300;
const JUSTIFICATIVA = { minimo: 15, maximo: 240 }; // a SEFAZ aceita 255; a coluna do banco, 240
const JA_INUTILIZADA = ['206', '256', '563'];
const AMBIENTES = { 1: 'producao', 2: 'homologacao' };
const NOME_AMBIENTE = { producao: 'produção', homologacao: 'homologação' };

const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const so = (v) => String(v ?? '').replace(/\D/g, '');
const texto = (v) => String(v ?? '').trim();
const numero = (n) => Number(n).toLocaleString('pt-BR');
const descreverFaixa = (inicio, fim) => (inicio === fim ? `número ${numero(inicio)}` : `números ${numero(inicio)} a ${numero(fim)}`);

/** Faixas livres entre `de` e `ate`. `ocupadas`: [{ inicio, fim }] em qualquer ordem. */
function faixasLivres(de, ate, ocupadas) {
	const livres = [];
	let proximo = de;
	for (const o of [...ocupadas].sort((a, b) => a.inicio - b.inicio)) {
		if (o.inicio > ate) break;
		if (o.inicio > proximo) livres.push({ inicio: proximo, fim: o.inicio - 1 });
		proximo = Math.max(proximo, o.fim + 1);
	}
	if (proximo <= ate) livres.push({ inicio: proximo, fim: ate });
	return livres.map((f) => ({ ...f, quantidade: f.fim - f.inicio + 1 }));
}

/** Séries próprias que dividem a numeração na SEFAZ (mesmo CNPJ, modelo e número de série), com a própria. */
const seriesDaNumeracao = (serie) => irmasDaNumeracao({ codigo: codigoReal(serie.codigo), mod_sintegra: serie.mod_sintegra, serie: serie.serie });

/** O mesmo, com o código do banco (sem codificar). */
async function irmasDaNumeracao(serie) {
	const linhas = await consultar(`SELECT s.CODIGO codigo, s.SERIE serie, e.CNPJ cnpj, s.FILIAL filial FROM series s JOIN empresas e ON e.FILIAL = s.FILIAL
		WHERE s.MOD_SINTEGRA = :modelo AND IFNULL(s.ORIGEM, 'P') <> 'T'`, { modelo: serie.mod_sintegra });
	const propria = linhas.find((l) => Number(l.codigo) === serie.codigo);
	const cnpj = propria ? so(propria.cnpj) : '';
	const irmas = linhas.filter((l) => cnpj && so(l.cnpj) === cnpj && Number(texto(l.serie)) === Number(serie.serie)).map((l) => Number(l.codigo));
	return [...new Set([serie.codigo, ...irmas])];
}

async function ambienteDaEmpresa(filial) {
	const [p] = await consultar('SELECT AMBIENTE ambiente FROM param_nfe WHERE FILIAL = :filial LIMIT 1', { filial });
	return p ? Number(p.ambiente) || 2 : null;
}

/** Por que a série não pode ter numeração inutilizada aqui ('' quando pode). */
function impedimento(serie, config, ambiente, env = process.env) {
	const doc = DOCUMENTO[serie.mod_sintegra];
	if (!doc) return 'A inutilização de numeração no MaestriaTech é só para NF-e (modelo 55) e NFC-e (modelo 65). Nos demais modelos, use o MaestriaTech desktop.';
	if (serie.origem === 'T') return 'Esta série é de notas de terceiros: a numeração é de quem emitiu a nota.';
	if (!/^\d+$/.test(serie.serie)) return 'A série precisa ter só números para inutilizar a numeração.';
	if (!ambiente) return 'A empresa não tem os parâmetros de NF-e/NFC-e. Cadastre-os antes de inutilizar a numeração.';
	if (!config.emite(doc.chave)) return `Para inutilizar pelo MaestriaTech, a empresa precisa ter o SysNF ativo para ${doc.nome}. Até lá, use o MaestriaTech desktop.`;
	if (!config.token) return 'O token da aplicação do SysNF não está configurado no servidor. Avise o suporte.';
	if (!config.tokenEmitente) return 'A empresa ainda não foi cadastrada como emitente no SysNF.';
	if (!chamadaPermitida(config.url, env)) return 'As chamadas ao SysNF não estão liberadas neste servidor. Avise o suporte.';
	return '';
}

/** Faixas ocupadas (notas e inutilizações) entre dois números, nas séries que dividem a numeração. */
async function ocupadas(codigos, ambiente, de, ate) {
	const [notas, inutilizadas] = await Promise.all([
		consultar('SELECT DISTINCT NUMERO_NF n FROM cad_nf WHERE SERIE IN (:codigos) AND NUMERO_NF BETWEEN :de AND :ate', { codigos, de, ate }),
		consultar(`SELECT NUM_INICIO inicio, NUM_FIM fim FROM num_inut_serie
			WHERE SERIE IN (:codigos) AND AMBIENTE_NFE = :ambiente AND NUM_FIM >= :de AND NUM_INICIO <= :ate`, { codigos, ambiente, de, ate }),
	]);
	return {
		notas: notas.map((l) => Number(l.n)).sort((a, b) => a - b),
		inutilizadas: inutilizadas.map((l) => ({ inicio: Number(l.inicio), fim: Number(l.fim) })),
	};
}

/** GET /serie/:id/numeracao — números livres e faixas já inutilizadas, das mais novas para as mais antigas. */
async function numeracao(id, { filialLiberada, env }) {
	const serie = await lerSerie(codigoReal(id), filialLiberada);
	const [config, ambiente] = await Promise.all([parametros.ler(serie.filial), ambienteDaEmpresa(serie.filial)]);
	const motivo = impedimento(serie, config, ambiente, env);
	const doc = DOCUMENTO[serie.mod_sintegra];
	const resposta = {
		codigo: serie.codigo, nome: serie.nome, serie: serie.serie, empresa: serie.empresa, documento: doc ? doc.nome : serie.modelo_nome,
		prim_nf: Number(serie.prim_nf) || 0, ult_nf: Number(serie.ult_nf) || 0, ambiente: AMBIENTES[ambiente] || null,
		disponivel: !motivo, motivo, limite_por_pedido: LIMITE_POR_PEDIDO, justificativa: JUSTIFICATIVA,
		calculada: false, livres: [], total_livres: 0, numeros_livres: 0, inutilizadas: [], total_inutilizadas: 0,
	};
	if (!doc || !ambiente || serie.origem === 'T') return resposta;

	const codigos = await seriesDaNumeracao(serie);
	const de = Math.max(1, resposta.prim_nf);
	const uso = await ocupadas(codigos, ambiente, de, resposta.ult_nf);
	const livres = faixasLivres(de, resposta.ult_nf, [...uso.notas.map((n) => ({ inicio: n, fim: n })), ...uso.inutilizadas]);
	const feitas = await consultar(`SELECT i.CODIGO codigo, i.NUM_INICIO inicio, i.NUM_FIM fim, DATE_FORMAT(i.DATA, '%Y-%m-%d %H:%i') data,
		i.PROTOCOLO_NFE protocolo, i.JUSTIFICATIVA justificativa, IFNULL(LENGTH(i.XML_ASSINATURA), 0) > 0 tem_xml
		FROM num_inut_serie i WHERE i.SERIE IN (:codigos) AND i.AMBIENTE_NFE = :ambiente ORDER BY i.NUM_INICIO DESC, i.CODIGO DESC`, { codigos, ambiente });
	return {
		...resposta, calculada: true,
		livres: livres.reverse().slice(0, LIMITE_LISTA), total_livres: livres.length, numeros_livres: livres.reduce((s, f) => s + f.quantidade, 0),
		inutilizadas: feitas.slice(0, LIMITE_LISTA).map((l) => ({
			codigo: Number(l.codigo), inicio: Number(l.inicio), fim: Number(l.fim), quantidade: Number(l.fim) - Number(l.inicio) + 1,
			data: l.data, protocolo: l.protocolo ? String(l.protocolo) : '', justificativa: texto(l.justificativa), tem_xml: Number(l.tem_xml) === 1,
		})),
		total_inutilizadas: feitas.length,
	};
}

/** Números e justificativa digitados. Quebras de linha e espaços repetidos viram um espaço (a SEFAZ recusa o XML com eles). */
function lerPedido(corpo) {
	const problemas = [];
	const inteiro = (v) => (/^\d{1,9}$/.test(texto(v)) ? Number(v) : NaN);
	const inicio = inteiro(corpo.inicio);
	const fim = inteiro(corpo.fim);
	const justificativa = String(corpo.justificativa ?? '').replace(/\s+/g, ' ').trim();
	if (!(inicio >= 1)) problemas.push('Informe o número inicial.');
	if (!(fim >= 1)) problemas.push('Informe o número final.');
	if (inicio >= 1 && fim >= 1) {
		if (fim < inicio) problemas.push('O número final deve ser maior ou igual ao inicial.');
		else if (fim - inicio + 1 > LIMITE_POR_PEDIDO) problemas.push(`Inutilize no máximo ${numero(LIMITE_POR_PEDIDO)} números por vez.`);
	}
	if (justificativa.length < JUSTIFICATIVA.minimo || justificativa.length > JUSTIFICATIVA.maximo) {
		problemas.push(`A justificativa deve ter de ${JUSTIFICATIVA.minimo} a ${JUSTIFICATIVA.maximo} caracteres.`);
	}
	if (corpo.confirmado !== true) problemas.push('Confirme a inutilização: ela não pode ser desfeita.');
	if (problemas.length) throw new ErroSerie('invalido', problemas.join(' '), { erros: problemas });
	return { inicio, fim, justificativa };
}

async function conferirFaixa(serie, codigos, ambiente, { inicio, fim }) {
	const primeiro = Math.max(1, Number(serie.prim_nf) || 0);
	const ultimo = Number(serie.ult_nf) || 0;
	if (fim > ultimo) throw new ErroSerie('invalido', `O último número usado nesta série é ${numero(ultimo)}: só dá para inutilizar até ele.`);
	if (inicio < primeiro) throw new ErroSerie('invalido', `O primeiro número desta série é ${numero(primeiro)}: só dá para inutilizar a partir dele.`);
	const uso = await ocupadas(codigos, ambiente, inicio, fim);
	if (uso.notas.length) {
		const lista = uso.notas.slice(0, 5).map(numero).join(', ');
		throw new ErroSerie('conflito', `Há faturamento no MaestriaTech com ${uso.notas.length === 1 ? 'o número' : 'os números'} ${lista}${uso.notas.length > 5 ? ` e mais ${uso.notas.length - 5}` : ''}. Escolha uma faixa sem faturamentos.`);
	}
	if (uso.inutilizadas.length) {
		const f = uso.inutilizadas[0];
		throw new ErroSerie('conflito', `A faixa inclui numeração já inutilizada: ${descreverFaixa(f.inicio, f.fim)}.`);
	}
}

/** O SysNF envia no ambiente do cadastro do emitente: só segue se for o mesmo dos parâmetros da empresa. */
async function conferirAmbiente(config, doc, ambiente, chamada) {
	const { dados } = await requisitar(config, { caminho: `/api/v1/emitentes/${config.cnpj}/nfce`, comEmitente: false, ...chamada });
	const noSysnf = texto((doc.chave === 'nfe' && dados.ambiente_nfe) || dados.ambiente).toLowerCase();
	if (noSysnf && noSysnf !== AMBIENTES[ambiente]) {
		throw new ErroDocumento(409, `O SysNF está em ${NOME_AMBIENTE[noSysnf] || noSysnf} para esta empresa, mas os parâmetros da ${doc.nome} estão em ${NOME_AMBIENTE[AMBIENTES[ambiente]]}. Acerte um dos dois antes de inutilizar.`, { codigo: 'ambiente_divergente' });
	}
}

/** Erro do SysNF no envio: sem resposta conclusiva, a faixa pode ter sido inutilizada e o usuário precisa saber disso. */
function erroDoEnvio(e) {
	if (e instanceof ErroDocumento) return e;
	const corpo = e.corpo || {};
	const cStat = texto(corpo.cStat);
	const recusada = corpo.codigo === 'inutilizacao_recusada';
	if (e.rede || Number(e.status) >= 500 || (recusada && !cStat)) {
		return new ErroDocumento(504, `Sem resposta conclusiva da SEFAZ: a faixa pode ter sido inutilizada. Nada foi gravado no MaestriaTech. Confira no portal da SEFAZ antes de tentar de novo. Detalhe: ${e.message}`, { codigo: 'sem_resposta_conclusiva' });
	}
	if (recusada) {
		const ja = JA_INUTILIZADA.includes(cStat) ? ' Esta numeração já está inutilizada na SEFAZ, sem registro no MaestriaTech.' : '';
		return new ErroDocumento(422, `A SEFAZ recusou a inutilização: ${e.message}${ja}`, { codigo: 'inutilizacao_recusada', cStat });
	}
	return traduzir(e);
}

/**
 * Inutiliza a faixa na SEFAZ e grava em num_inut_serie. corpo: { inicio, fim, justificativa, confirmado }.
 * Devolve { serie, registro, message } (registro: o que foi gravado, para o log).
 */
async function inutilizar(id, corpo, { filialLiberada, http, env = process.env, agora = new Date() }) {
	const pedido = lerPedido(corpo || {});
	const serie = await lerSerie(codigoReal(id), filialLiberada);
	const [config, ambiente] = await Promise.all([parametros.ler(serie.filial), ambienteDaEmpresa(serie.filial)]);
	const motivo = impedimento(serie, config, ambiente, env);
	if (motivo) throw new ErroSerie('conflito', motivo);
	const doc = DOCUMENTO[serie.mod_sintegra];
	const codigos = await seriesDaNumeracao(serie);
	await conferirFaixa(serie, codigos, ambiente, pedido);

	const chamada = { env, ...(http ? { http } : {}) };
	try { await conferirAmbiente(config, doc, ambiente, chamada); } catch (e) { throw traduzir(e); }
	let dados;
	try {
		({ dados } = await requisitar(config, {
			metodo: 'POST', caminho: `/api/v1/${doc.chave}/inutilizar`, ...chamada,
			corpo: {
				empresa_cnpj: config.cnpj, serie: Number(serie.serie), numero_inicial: pedido.inicio, numero_final: pedido.fim,
				justificativa: pedido.justificativa, ano: new Date(agora.getTime() - 3 * 3600000).getUTCFullYear(),
			},
		}));
	} catch (e) { throw erroDoEnvio(e); }
	if (dados.simulado) throw new ErroDocumento(409, 'O SysNF está em modo simulado: nada foi enviado à SEFAZ nem gravado no MaestriaTech.', { codigo: 'sysnf_simulado' });
	if (texto(dados.cStat) !== '102') {
		throw new ErroDocumento(502, `A SEFAZ não confirmou a inutilização (${texto(dados.cStat) || 'sem código'}${dados.mensagem ? `: ${texto(dados.mensagem)}` : ''}). Nada foi gravado no MaestriaTech.`, { codigo: 'nao_homologada' });
	}

	const protocolo = so(dados.protocolo);
	const faixa = descreverFaixa(pedido.inicio, pedido.fim);
	const registro = {
		filial: serie.filial, serie: codigoReal(serie.codigo), inicio: pedido.inicio, fim: pedido.fim, ambiente, protocolo: protocolo || null,
		justificativa: pedido.justificativa, xml: texto(dados.xml) || null, chave: texto(dados.id_inutilizacao).replace(/^ID/, '').slice(0, 44) || null,
	};
	let codigo;
	try {
		[codigo] = await principal.query(`INSERT INTO num_inut_serie (FILIAL, SERIE, NUM_INICIO, NUM_FIM, AMBIENTE_NFE, PROTOCOLO_NFE, JUSTIFICATIVA, XML_ASSINATURA, CHAVE_NF)
			VALUES (:filial, :serie, :inicio, :fim, :ambiente, :protocolo, :justificativa, :xml, :chave)`, { replacements: registro });
	} catch (e) {
		// A SEFAZ já homologou: o usuário precisa do protocolo para o suporte registrar a faixa
		console.error(`Inutilização homologada e não gravada: série ${registro.serie}, ${faixa}, protocolo ${protocolo}:`, e.message);
		throw new ErroDocumento(500, `A SEFAZ homologou a inutilização (${faixa}, protocolo ${protocolo}), mas não foi possível gravar no MaestriaTech. Anote o protocolo e avise o suporte; não envie de novo.`, { codigo: 'homologada_sem_gravar', protocolo });
	}
	return {
		serie, registro: { ...registro, codigo },
		message: `Numeração inutilizada: ${faixa}. Protocolo ${protocolo}.${registro.xml ? '' : ' O SysNF não devolveu o XML da inutilização.'}`,
	};
}

/** XML da inutilização (ProcInutNFe) gravado pelo SAX Web ou pelo desktop. */
async function xml(codigo, { filialLiberada }) {
	const [l] = await consultar(`SELECT FILIAL filial, NUM_INICIO inicio, NUM_FIM fim, CHAVE_NF chave, XML_ASSINATURA xml FROM num_inut_serie WHERE CODIGO = :codigo`, { codigo: Number(codigo) || 0 });
	if (!l || !(await filialLiberada(l.filial))) throw new ErroSerie('nao_encontrado', 'Inutilização não encontrada.');
	const conteudo = Buffer.isBuffer(l.xml) ? l.xml.toString('utf8') : String(l.xml ?? '');
	if (!conteudo.trim()) throw new ErroSerie('conflito', 'O XML desta inutilização não está gravado no MaestriaTech.');
	return { nome: `${texto(l.chave) || `inutilizacao_${l.inicio}_${l.fim}`}-procInutNFe.xml`, xml: conteudo };
}

module.exports = { numeracao, inutilizar, xml, faixasLivres, irmasDaNumeracao, ambienteDaEmpresa, ocupadas, impedimento, lerPedido, LIMITE_POR_PEDIDO };
