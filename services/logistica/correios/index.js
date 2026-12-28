const { QueryTypes } = require('sequelize');
const { PDFDocument } = require('pdf-lib');
const db_principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');
const auditoria = require('../../../utils/auditoria');
const b = require('../../financeiro/baixa/banco');
const { inserirReceber } = require('../../financeiro/baixa/titulo');
const regras = require('./regras');
const dados = require('./dados');
const http = require('./cliente_http');

/*
 * Etiqueta dos Correios do faturamento (pré-postagem). Regras em regras.js, banco em dados.js, chamadas em cliente_http.js.
 *
 * Para não repetir etiqueta (no desktop, o PDF que demorava criava outra pré-postagem):
 *   - uma geração por nota de cada vez (GET_LOCK);
 *   - nota com etiqueta devolve a que existe; outra só com `nova: true`, escolhida pelo usuário;
 *   - PDF ainda não pronto: pede de novo a mesma etiqueta, pelo mesmo recibo;
 *   - sem resposta dos Correios na criação: não repete sozinho, porque a etiqueta pode ter sido criada.
 */

class ErroEtiqueta extends Error {
	constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; this.extra = extra; }
}

const ROTULOS = {
	rastreio: 'Etiqueta dos Correios', tipo: 'Tipo da embalagem', altura: 'Altura (cm)', largura: 'Largura (cm)', comprimento: 'Comprimento (cm)', diametro: 'Diâmetro (cm)',
	peso: 'Peso da etiqueta (kg)', documento: 'Documento', cliente: 'Cliente', valor: 'Valor', vencimento: 'Vencimento',
};
const descricaoDa = (nf) => `faturamento ${nf.serie}/${nf.numero}`;
const esperar = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
const TENTATIVAS_PDF = 3;
const esperaPdf = () => Number(process.env.CORREIOS_ESPERA_PDF_MS) || 2000;

/** Erro dos Correios como resposta para a tela. */
function traduzir(erro, contexto) {
	if (!(erro instanceof http.ErroCorreios)) return erro;
	if (erro.codigo === 'nao_liberado') return new ErroEtiqueta(503, erro.message);
	return new ErroEtiqueta(502, `${contexto}: ${erro.message}`);
}

async function comTrava(codigo, trabalho) {
	const nome = `${bancoEmpresa.prefixo()}_correios_${codigo}`.slice(0, 64);
	const trava = await db_principal.transaction();
	try {
		const [r] = await db_principal.query('SELECT GET_LOCK(:nome, 2) AS ok', { type: QueryTypes.SELECT, replacements: { nome }, transaction: trava });
		if (Number(r && r.ok) !== 1) throw new ErroEtiqueta(409, 'A etiqueta desta nota está sendo gerada agora. Aguarde alguns segundos e tente de novo.');
		return await trabalho();
	} finally {
		await db_principal.query('SELECT RELEASE_LOCK(:nome)', { replacements: { nome }, transaction: trava }).catch(() => {});
		await trava.commit().catch(() => {});
	}
}

async function carregar(codigo) {
	const d = await dados.carregar(codigo);
	if (!d) throw new ErroEtiqueta(404, 'Faturamento não encontrado.');
	return d;
}

/** Chama os Correios com o acesso guardado; vencido ou recusado (401), pede outro e tenta mais uma vez. */
async function comAcesso(conf, chamada) {
	const { data, hora } = b.agora();
	const renovar = async () => { const a = await http.autenticar(conf); Object.assign(conf, a); await dados.gravarToken(conf, a); };
	if (!conf.token || !conf.validade || conf.validade <= `${data} ${hora}`) await renovar();
	try { return await chamada(conf.token); } catch (e) {
		if (e.status !== 401) throw e;
		await renovar();
		return chamada(conf.token);
	}
}

/** Situação da etiqueta para a janela. Usuário, senha e token não saem daqui. */
async function abrir(codigo) {
	const { nota, config } = await carregar(codigo);
	const [lista, embalagens] = await Promise.all([dados.etiquetas(codigo), dados.embalagens(nota.filial)]);
	const [atual, ...anteriores] = lista;
	const cobrar = !!(config.contrato && config.contrato.cobrar);
	return {
		nota: { codigo: nota.codigo, numero: nota.numero, serie: nota.serie, transportadora: nota.transportadora_nome, servico: config.servico, autorizada: nota.situacao === 'A' },
		destinatario: nota.destinatario, remetente: { nome: config.remetente.nome, cidade: config.remetente.cidade, uf: config.remetente.uf }, contrato: !!config.contrato,
		peso: nota.peso, embalagem: nota.embalagem, embalagens, tipos: regras.EMBALAGENS, exigidas: regras.EXIGIDAS,
		etiqueta: atual || null, anteriores, pendencias: regras.pendencias({ nota, config }),
		cobranca_pendente: cobrar && !!atual && !lista.some((e) => e.titulo),
	};
}

/** Frete do contrato do cliente: cotação e um só título por nota. Falha não desfaz a etiqueta: devolve o aviso. */
async function cobrarFrete({ nota, config, etiqueta, req }) {
	const { contrato } = config;
	if (!contrato || !contrato.cobrar) return {};
	if ((await dados.etiquetas(nota.codigo)).some((e) => e.titulo)) return {};
	try {
		const r = await comAcesso(config, (token) => http.cotar(token, config.servico, regras.parametrosPreco({ nota, config })));
		const frete = regras.preco(r.pcFinal);
		if (!(frete > 0)) return { aviso: 'Os Correios não informaram o preço do frete: o título a receber não foi gerado.' };
		const hoje = b.agora().data;
		const { valor, vencimento } = regras.tituloFrete({ frete, contrato, hoje });
		const documento = `FRETE-${nota.serie}/${nota.numero}`;
		const titulo = await b.emTransacao(null, async (t) => {
			const id = await inserirReceber(t, {
				filial: contrato.filial, documento, cliente: contrato.cliente, valor, data: vencimento, lancamento: hoje, plano: contrato.plano, centro: contrato.centro,
				tipoRecebimento: contrato.tipo_recebimento, vendedor: nota.vendedor, projeto: contrato.projeto, atividade: contrato.atividade,
				historico: `TÍTULO GERADO AO GERAR RASTREIO E COTAÇÃO DE FRETE DOS CORREIOS PARA O FATURAMENTO ${nota.serie}/${nota.numero}`,
			});
			await dados.atualizar(etiqueta, { frete, titulo: id }, t);
			return Number(id);
		});
		await auditoria.registrar(req, { tabela: 'ct_receb', entidade: 'Conta a receber', registroId: titulo, acao: 'I', rotulos: ROTULOS, depois: { documento, cliente: contrato.cliente, valor, vencimento }, descricao: `frete dos Correios do ${descricaoDa(nota)}` });
		return { titulo, frete, valor };
	} catch (erro) {
		console.error(`[correios] frete da nota ${nota.codigo}:`, erro.message);
		return { aviso: erro instanceof http.ErroCorreios ? `O título do frete não foi gerado: ${erro.message}` : 'O título do frete não foi gerado.' };
	}
}

/** Busca o PDF da etiqueta (o guardado ou o dos Correios). Devolve o base64, ou '' se ainda não ficou pronto. */
async function buscarPdf(config, etiqueta, tentativas = TENTATIVAS_PDF) {
	if (etiqueta.tem_pdf) return dados.conteudo(etiqueta.id, 'ETIQUETA_CORREIOS');
	const pedir = async () => {
		const r = await comAcesso(config, (token) => http.pedirRotulo(token, etiqueta.pre_postagem));
		if (!r.idRecibo) throw new http.ErroCorreios('os Correios não devolveram o recibo da etiqueta.', { codigo: 'formato' });
		etiqueta.recibo = String(r.idRecibo);
		await dados.atualizar(etiqueta.id, { recibo: etiqueta.recibo });
	};
	if (!etiqueta.recibo) await pedir();
	let refeito = false;
	for (let i = 0; i < tentativas; i += 1) {
		if (i) await esperar(esperaPdf());
		try {
			const r = await comAcesso(config, (token) => http.baixarRotulo(token, etiqueta.recibo));
			const pdf = String(r.dados || '');
			if (!Buffer.from(pdf, 'base64').subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new http.ErroCorreios('os Correios devolveram um arquivo que não é PDF.', { codigo: 'formato' });
			await dados.atualizar(etiqueta.id, { pdf });
			etiqueta.tem_pdf = true;
			return pdf;
		} catch (e) {
			if (e.codigo === 'processando') continue;
			// Recibo vencido ou desconhecido: outro recibo para a MESMA pré-postagem (não cria etiqueta)
			if (refeito || !etiqueta.pre_postagem || ![400, 404, 410].includes(e.status)) throw e;
			refeito = true;
			await pedir();
		}
	}
	return '';
}

/**
 * Gera a etiqueta da nota ou devolve a que já existe. `nova`: outra pré-postagem, mantendo a anterior.
 * `embalagem` é gravada na nota; `peso` vale só para a etiqueta (o peso da nota autorizada não muda).
 */
async function gerar(codigo, { nova = false, embalagem = null, peso = null, req } = {}) {
	return comTrava(codigo, async () => {
		const { nota, config } = await carregar(codigo);
		const lista = await dados.etiquetas(codigo);
		if (lista.length && !nova) {
			let pronto = lista[0].tem_pdf;
			let aviso = '';
			if (!pronto) try { pronto = !!(await buscarPdf(config, lista[0], 1)); } catch (e) { aviso = e.message; }
			return { criada: false, etiqueta: lista[0], pdf_pronto: pronto, avisos: aviso ? [aviso] : [] };
		}
		if (embalagem) {
			const { valores, erros } = regras.lerEmbalagem(embalagem);
			if (erros.length) throw new ErroEtiqueta(422, 'Confira a embalagem.', { erros });
			const antes = nota.embalagem;
			nota.embalagem = valores;
			if (Object.keys(valores).some((k) => valores[k] !== antes[k])) {
				await dados.gravarEmbalagem(codigo, valores);
				await auditoria.registrar(req, { tabela: 'cad_nf', entidade: 'Faturamento', registroId: codigo, acao: 'A', antes, depois: valores, rotulos: ROTULOS, descricao: `embalagem dos Correios do ${descricaoDa(nota)}` });
			}
		}
		if (peso !== null && peso !== undefined && String(peso).trim() !== '') {
			const p = Number(String(peso).trim().replace(',', '.'));
			if (!(p > 0) || p > 1000) throw new ErroEtiqueta(422, 'Informe o peso do pacote em quilos.', { erros: ['Informe o peso do pacote em quilos.'] });
			nota.peso = p;
		}
		const erros = regras.pendencias({ nota, config });
		if (erros.length) throw new ErroEtiqueta(422, 'Falta completar os dados da etiqueta.', { erros });

		let r;
		try {
			r = await comAcesso(config, (token) => http.prePostar(token, regras.corpoPrePostagem({ nota, config, hoje: b.agora().data })));
		} catch (e) {
			if (!e.incerto) throw traduzir(e, 'Os Correios não geraram a etiqueta');
			throw new ErroEtiqueta(502, 'Os Correios não responderam a tempo e a etiqueta pode ter sido criada. Confira a pré-postagem no site dos Correios antes de tentar de novo.', { incerto: true });
		}
		const id = String(r.id || '').trim();
		const rastreio = String(r.codigoObjeto || '').trim();
		if (!id || !rastreio) throw new ErroEtiqueta(502, 'Os Correios não devolveram o código da etiqueta. Confira a pré-postagem no site dos Correios antes de tentar de novo.', { incerto: true });
		let etiquetaId;
		try {
			etiquetaId = await dados.gravarPrePostagem({ nf: nota, conf: config, id, codigo: rastreio, usuario: req && req.userId, anteriores: lista });
		} catch (e) {
			console.error(`[correios] pré-postagem ${id} (${rastreio}) da nota ${codigo} criada, mas não gravada:`, e);
			throw new ErroEtiqueta(500, `A etiqueta ${rastreio} foi criada nos Correios, mas não foi gravada no MaestriaTech. Anote o código e não gere outra.`, { incerto: true });
		}
		await auditoria.registrar(req, {
			tabela: 'cad_nf', entidade: 'Faturamento', registroId: codigo, acao: 'A', rotulos: ROTULOS, antes: { rastreio: lista[0] ? lista[0].codigo : '' }, depois: { rastreio, peso: nota.peso },
			descricao: `${lista.length ? 'nova etiqueta' : 'etiqueta'} dos Correios do ${descricaoDa(nota)}`,
		});
		const etiqueta = { id: etiquetaId, codigo: rastreio, pre_postagem: id, recibo: '', tem_pdf: false };
		const avisos = [];
		const cobranca = await cobrarFrete({ nota, config, etiqueta: etiquetaId, req });
		if (cobranca.aviso) avisos.push(cobranca.aviso);
		let pronto = false;
		try { pronto = !!(await buscarPdf(config, etiqueta, 1)); } catch (e) { avisos.push(`O PDF da etiqueta ainda não veio: ${e.message}`); }
		return { criada: true, etiqueta: { id: etiquetaId, codigo: rastreio }, pdf_pronto: pronto, titulo: cobranca.titulo || 0, frete: cobranca.frete || 0, avisos };
	});
}

/** Tenta de novo a cotação e o título do contrato do cliente, quando falharam na geração. */
async function cobrar(codigo, { req } = {}) {
	return comTrava(codigo, async () => {
		const { nota, config } = await carregar(codigo);
		const lista = await dados.etiquetas(codigo);
		if (!lista.length) throw new ErroEtiqueta(409, 'Gere a etiqueta antes do título do frete.');
		if (!config.contrato || !config.contrato.cobrar) throw new ErroEtiqueta(409, 'O cliente não tem contrato dos Correios com cobrança do frete.');
		if (lista.some((e) => e.titulo)) throw new ErroEtiqueta(409, 'O título do frete desta nota já foi gerado.');
		const r = await cobrarFrete({ nota, config, etiqueta: lista[0].id, req });
		if (!r.titulo) throw new ErroEtiqueta(502, r.aviso || 'O título do frete não foi gerado.');
		return r;
	});
}

const NAO_PRONTA = 'Os Correios ainda estão preparando o PDF desta etiqueta. Aguarde um minuto e tente de novo: a etiqueta é a mesma.';

async function etiquetaDa(codigo) {
	const d = await carregar(codigo);
	const [etiqueta] = await dados.etiquetas(codigo);
	if (!etiqueta) throw new ErroEtiqueta(409, 'Esta nota ainda não tem etiqueta dos Correios.');
	return { ...d, etiqueta };
}

/** PDF da etiqueta atual, marcada como impressa. */
async function imprimir(codigo, tentativas) {
	return comTrava(codigo, async () => {
		const { config, etiqueta } = await etiquetaDa(codigo);
		let pdf;
		try { pdf = await buscarPdf(config, etiqueta, tentativas); } catch (e) { throw traduzir(e, 'Não foi possível baixar a etiqueta'); }
		if (!pdf) throw new ErroEtiqueta(409, NAO_PRONTA, { processando: true });
		if (!etiqueta.impressa) await dados.atualizar(etiqueta.id, { impressa: 'S' });
		return { arquivo: Buffer.from(pdf, 'base64'), nome: `etiqueta-${etiqueta.codigo || codigo}.pdf` };
	});
}

/** Declaração de conteúdo em HTML, como os Correios devolvem. */
async function declaracao(codigo) {
	const { config, etiqueta } = await etiquetaDa(codigo);
	if (etiqueta.tem_declaracao) return dados.conteudo(etiqueta.id, 'DECLARACAO_CONTEUDO_CORREIOS');
	if (!etiqueta.pre_postagem) throw new ErroEtiqueta(409, 'Esta etiqueta não tem o código da pré-postagem: imprima a declaração pelo site dos Correios.');
	try {
		const html = await comAcesso(config, (token) => http.declaracao(token, etiqueta.pre_postagem));
		if (!html.trim()) throw new http.ErroCorreios('a declaração veio vazia.', { codigo: 'formato' });
		await dados.atualizar(etiqueta.id, { declaracao: html });
		return html;
	} catch (e) { throw traduzir(e, 'Não foi possível baixar a declaração de conteúdo'); }
}

/** PDF único com as etiquetas das notas, na ordem pedida. Devolve também as que ficaram de fora, com o motivo. */
async function imprimirLote(codigos) {
	const final = await PDFDocument.create();
	const falhas = [];
	for (const codigo of codigos) {
		try {
			const { arquivo } = await imprimir(codigo, 1);
			const origem = await PDFDocument.load(arquivo, { ignoreEncryption: true });
			for (const p of await final.copyPages(origem, origem.getPageIndices())) final.addPage(p);
		} catch (e) {
			if (!(e instanceof ErroEtiqueta)) console.error(`[correios] etiqueta da nota ${codigo} fora do lote:`, e);
			falhas.push({ codigo, motivo: e instanceof ErroEtiqueta ? e.message : 'Não foi possível juntar o PDF desta etiqueta.' });
		}
	}
	return { arquivo: final.getPageCount() ? Buffer.from(await final.save()) : null, falhas };
}

/**
 * Geração automática depois da autorização da nota (gerarEtiquetaCorreiosAPI do desktop). Nunca lança erro. Falha avisa
 * quem autorizou pelo sino e entra na fila do desktop; sem resposta dos Correios não entra, para não repetir a etiqueta.
 */
async function aposAutorizar(codigo, usuario) {
	let nf = null;
	try {
		if (!http.liberado()) return false;
		const d = await dados.carregar(codigo);
		if (!d || !d.config.ativa || !d.config.servico || d.nota.entrada) return false;
		nf = d.nota;
		if ((await dados.etiquetas(codigo)).length) return false;
		const r = await gerar(codigo, { req: { userId: Number(usuario) || 0, headers: {}, origemAuditoria: 'SAXWEB CORREIOS' } });
		if (r.avisos.length) await avisar(nf, usuario, `Etiqueta ${r.etiqueta.codigo} gerada, com aviso`, r.avisos.join(' '));
		return r.criada;
	} catch (erro) {
		const conhecido = erro instanceof ErroEtiqueta;
		console.error(`[correios] geração automática da nota ${codigo}:`, conhecido ? erro.message : erro);
		if (nf) {
			const motivo = conhecido ? [erro.message, ...(erro.extra.erros || [])].join(' ') : 'Não foi possível gerar a etiqueta.';
			if (!(erro.extra && erro.extra.incerto)) await dados.pendencia(nf, usuario, motivo).catch((e) => console.error('[correios] pendência:', e.message));
			await avisar(nf, usuario, 'Etiqueta dos Correios não gerada', motivo);
		}
		return false;
	}
}

async function avisar(nf, usuario, titulo, mensagem) {
	if (!(Number(usuario) > 0)) return;
	await require('../../../utils/notificacao').criar(usuario, {
		tipo: 'CORREIOS', titulo: `${titulo}: nota ${nf.serie}/${nf.numero}`, mensagem: `${mensagem} A nota continua autorizada.`, link: `financial/billings/view/${nf.codigo}`,
		registroTabela: 'cad_nf', registroId: nf.codigo, situacao: /não gerada/.test(titulo) ? 'E' : 'C',
	}).catch((e) => console.error('[correios] aviso:', e.message));
}

module.exports = { ErroEtiqueta, abrir, gerar, cobrar, imprimir, declaracao, imprimirLote, aposAutorizar, MAX_LOTE: regras.MAX_LOTE };
