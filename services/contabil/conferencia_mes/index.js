const b = require('../../fiscal/dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const filiais = require('../../../utils/filiais_usuario');
const area = require('../area_contador/regras');
const regras = require('./regras');

/*
 * Conferência do mês (docs/contador/01_decisoes.md, etapa 5): tudo o que precisa estar certo antes de gerar os SPEDs e fechar
 * o mês de uma empresa. Só lê. Os itens vêm em blocos, pedidos em separado pela tela, porque a validação dos SPEDs monta o
 * arquivo inteiro em memória. Cada bloco segue a permissão da tela de origem e, sem ela, volta BLOQUEADO.
 *
 * Datas: documentos emitidos e numeração pela emissão; notas recebidas, espelho e SPED pela saída/entrada.
 */

const { n, item } = regras;
const PRI = () => bancoEmpresa.banco('principal');
const SPED = () => bancoEmpresa.banco('sped_efd');
const hojeSP = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const br = (d) => (d instanceof Date ? d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : String(d || '').slice(0, 10).split('-').reverse().join('/'));

class ErroConferencia extends Error {
	constructor(status, mensagem) { super(mensagem); this.status = status; }
}

/** Documentos emitidos sem autorização e XML que falta, pela mesma leitura do pacote mensal de XML. */
async function documentos(req, ctx) {
	const visivelNotas = await require('../../../controllers/financeiro/faturamento_acoes').condicao(req, 'N');
	const completa = visivelNotas === await filiais.condicao(req, 'N.FILIAL');
	const p = await require('../../fiscal/pacote_xml').montar({ filial: ctx.filial, mes: ctx.mes, recebidas: true }, { visivelNotas, completa }, { arquivo: false, hoje: ctx.hoje });
	// Séries que já tiveram NFS-e autorizada pelo SAX: nas outras, a nota é emitida fora (portal da prefeitura)
	const comNfse = p.linhas.some((l) => l.modelo === '99' && l.situacao === 'PENDENTE') ? await b.consultar(`SELECT S.CODIGO serie FROM ${PRI()}.series S
		WHERE S.FILIAL = :filial AND S.MODELO = '99' AND EXISTS (SELECT 1 FROM ${PRI()}.cad_nf N WHERE N.SERIE = S.CODIGO AND N.SITUACAO_NFSE = 'A')`, ctx) : [];
	const itens = regras.itensDocumentos(p.linhas, new Set(comNfse.map((l) => n(l.serie))));
	return completa ? itens : itens.map((i) => ({ ...i, texto: `${i.texto} Só foram conferidas as notas que você pode ver.` }));
}

/** Números pulados no mês, por numeração da SEFAZ (as séries próprias do mesmo CNPJ, modelo e número contam juntas). */
async function numeracao(req, ctx) {
	const inutilizacao = require('../../vendas/serie_inutilizacao');
	const series = await b.consultar(`SELECT S.CODIGO codigo, S.FILIAL filial, TRIM(S.NOME) nome, TRIM(S.SERIE) serie, TRIM(S.MOD_SINTEGRA) mod_sintegra, MIN(N.NUMERO_NF) menor, MAX(N.NUMERO_NF) maior
		FROM ${PRI()}.cad_nf N JOIN ${PRI()}.series S ON S.CODIGO = N.SERIE
		WHERE N.FILIAL = :filial AND S.ORIGEM = 'P' AND S.MOD_SINTEGRA IN ('55', '65') AND N.NUMERO_NF > 0 AND N.DATA_EMISSAO BETWEEN :de AND :ate
		GROUP BY S.CODIGO, S.FILIAL, S.NOME, S.SERIE, S.MOD_SINTEGRA ORDER BY S.MOD_SINTEGRA, S.CODIGO`, ctx);
	const ambiente = series.length ? await inutilizacao.ambienteDaEmpresa(ctx.filial) : null;
	const [vistas, saida] = [new Set(), []];
	for (const s of series) {
		if (vistas.has(n(s.codigo))) continue;
		const codigos = await inutilizacao.irmasDaNumeracao({ ...s, codigo: n(s.codigo) });
		codigos.forEach((c) => vistas.add(c));
		const irmas = series.filter((x) => codigos.includes(n(x.codigo)));
		const [antes] = await b.consultar(`SELECT MAX(NUMERO_NF) numero FROM ${PRI()}.cad_nf WHERE SERIE IN (:codigos) AND DATA_EMISSAO < :de AND DATA_EMISSAO > '1900-01-01'`, { codigos, de: ctx.de });
		const trecho = regras.trechoDoMes({ menor: Math.min(...irmas.map((x) => n(x.menor))), maior: Math.max(...irmas.map((x) => n(x.maior))), anterior: antes && antes.numero });
		const uso = await inutilizacao.ocupadas(codigos, ambiente || 1, trecho.de, trecho.ate);
		saida.push({ nome: `${s.serie} (${s.mod_sintegra === '65' ? 'NFC-e' : 'NF-e'})`, livres: inutilizacao.faixasLivres(trecho.de, trecho.ate, [...uso.notas.map((x) => ({ inicio: x, fim: x })), ...uso.inutilizadas]) });
	}
	return [regras.itemNumeracao(saida)];
}

async function espelho(req, ctx) {
	const q = { filiais: String(ctx.filial), mes: ctx.mes };
	const [pendentes, diferencas, auditoria] = await Promise.all([
		require('../espelho_fiscal').pendentes(req, q), require('../espelho_fiscal').diferencas(req, q), require('../espelho_fiscal_auditoria').auditar(req, q),
	]);
	const nota = (x) => `Nota ${x.numero} · série ${x.serie}${x.participante ? ` · ${x.participante}` : ''}`;
	const total = pendentes.notas.length + pendentes.ctes;
	return [
		regras.contagem('espelho_pendente', 'Espelho fiscal: documentos fora do espelho', total, {
			situacao: 'GRAVE', texto: `${regras.plural(total, 'documento do faturamento ainda não está', 'documentos do faturamento ainda não estão')} no espelho fiscal, que é o que vai para o SPED Fiscal.`,
			ok: 'Todos os documentos do mês estão no espelho fiscal.', exemplos: [...pendentes.notas.map(nota), ...(pendentes.ctes ? [regras.plural(pendentes.ctes, 'CT-e', 'CT-e')] : [])],
		}),
		regras.contagem('espelho_diferente', 'Espelho fiscal: diferenças com o faturamento', diferencas.total, {
			texto: `${regras.plural(diferencas.total, 'nota mudou ou saiu', 'notas mudaram ou saíram')} do faturamento depois de copiadas para o espelho.`, ok: 'O espelho fiscal está igual ao faturamento.',
			exemplos: diferencas.notas.map((x) => `${nota(x)}: ${x.excluida ? 'excluída do faturamento' : regras.plural(x.diferencas.length, 'campo diferente', 'campos diferentes')}`),
		}),
		regras.contagem('espelho_auditoria', 'Espelho fiscal: auditoria das notas', auditoria.total, {
			texto: `${regras.plural(auditoria.total, 'nota tem', 'notas têm')} total, chave, CFOP, CST ou situação para conferir.`, ok: 'A auditoria não encontrou problemas nas notas.',
			exemplos: auditoria.notas.map((x) => `${nota(x)}: ${x.problemas.map((p) => p.texto).join('; ')}`),
		}),
	];
}

const semTabela = (e) => /doesn't exist|ER_NO_SUCH_TABLE|Unknown (column|database)/i.test(e.message);

async function ciap(req, ctx) {
	const { LIGACAO } = require('../../sped_fiscal/blocoG');
	const titulo = 'CIAP';
	try {
		const bens = await b.consultar(`SELECT b.ID id, b.NUMERO_NF nota, NOT EXISTS (SELECT 1 FROM ${SPED()}.mvto_ciap m WHERE ${LIGACAO}) sem_parcelas
			FROM ${SPED()}.prod_ciap b WHERE b.FILIAL = :filial AND b.CREDITAR_ICMS = 'S' AND b.DATA_ENTRADA <= :ate`, ctx);
		if (!bens.length) return [item('ciap', titulo, 'NEUTRO', 'A empresa não tem bens com crédito de ICMS no CIAP.')];
		const sem = bens.filter((x) => n(x.sem_parcelas));
		return [regras.contagem('ciap', titulo, sem.length, {
			texto: `${regras.plural(sem.length, 'bem está', 'bens estão')} sem as parcelas geradas: o crédito não vai no SPED Fiscal.`, ok: 'Todos os bens com crédito têm as parcelas geradas.',
			exemplos: sem.map((x) => `Bem ${x.id}${n(x.nota) ? ` · nota ${x.nota}` : ''}`),
		})];
	} catch (e) {
		if (semTabela(e)) return [item('ciap', titulo, 'NEUTRO', 'A empresa não usa o CIAP.')];
		throw e;
	}
}

async function blocoK(req, ctx) {
	const [coluna] = await require('../../../utils/parametros_cliente').colunasExistentes('empresa_parametros', ['sped_bloco_k']).catch(() => []);
	const [p] = coluna ? await b.consultar(`SELECT sped_bloco_k leiaute FROM ${PRI()}.empresa_parametros WHERE empresa_id = :filial LIMIT 1`, ctx) : [];
	let linhas = [];
	try {
		linhas = await b.consultar(`SELECT SITUACAO situacao, ITENS itens, NEGATIVOS negativos FROM ${PRI()}.sped_estoque_apuracao WHERE FILIAL = :filial AND ANO = :ano AND MES = :mesNumero`, ctx);
	} catch (e) { if (!semTabela(e)) throw e; }
	return [regras.itemBlocoK(ctx.simples ? 'NAO_GERA' : p && p.leiaute, linhas[0])];
}

/** Aviso do SPED que ainda não tem arquivo: depois de fechar o mês, não é possível gerar. tipo: letra em cad_sped (desktop). */
async function semArquivo(chave, titulo, gerado, tipo, ctx) {
	if (gerado) return [];
	const [desktop] = await b.consultar(`SELECT 1 ok FROM ${PRI()}.cad_sped WHERE LIG_ID_FILIAL = :filial AND ANO = :ano AND MES = :mesNumero AND TIPO_ARQUIVO = :tipo LIMIT 1`, { ...ctx, tipo }).catch((e) => { if (semTabela(e)) return []; throw e; });
	return desktop ? [] : [item(`${chave}_arquivo`, `${titulo}: arquivo`, 'AVISO', 'O arquivo do mês ainda não foi gerado. Com o mês fechado, não é possível gerar.', { quantidade: 1 })];
}
const transmitido = (chave, titulo, data) => item(chave, titulo, 'OK', `Arquivo transmitido${data ? ` em ${br(data)}` : ''}.`);

/** Valida o SPED Fiscal com as opções do último arquivo do mês ou, sem ele, com as padrão da empresa. */
async function spedFiscal(req, ctx) {
	const [chave, titulo] = ['sped_fiscal', 'SPED Fiscal'];
	const geracao = require('../../sped_fiscal/geracao');
	const { linhas } = await geracao.listar({ filial: ctx.filial, ano: ctx.ano, mes: ctx.mesNumero, limite: 20 });
	const enviado = linhas.find((g) => g.SITUACAO === 'T');
	if (enviado) return [transmitido(chave, titulo, enviado.DATA_TRANSMISSAO)];
	if (ctx.simples && !linhas.length) return [item(chave, titulo, 'NEUTRO', 'Não se aplica ao Simples Nacional.')];
	const ultima = linhas.length ? await geracao.ler(linhas[0].ID) : null;
	const { lerOpcoes } = require('../../../controllers/contabil/sped_fiscal');
	const parametros = await require('../../sped_fiscal/motor').lerParametros(ctx.filial);
	const opcoes = lerOpcoes({ ...require('../../sped_fiscal/opcoes_tela').padroes(parametros), ...((ultima && ultima.OPCOES) || {}) });
	const validado = regras.itemSped(chave, titulo, await require('../../sped_fiscal/validacao').validar({ filial: ctx.filial, ano: ctx.ano, mes: ctx.mesNumero, opcoes: { ...opcoes, finalidade: '0' } }));
	return [validado, ...await semArquivo(chave, titulo, linhas.some((g) => g.SITUACAO === 'C'), 'F', ctx)];
}

/** O SPED PIS/COFINS é um por CNPJ raiz: só confere quem tem todas as empresas da raiz. */
async function spedContribuicoes(req, ctx) {
	const [chave, titulo] = ['sped_contribuicoes', 'SPED PIS/COFINS'];
	const pessoa = (await require('../../sped_contribuicoes/consulta').pessoasJuridicas(req)).find((p) => p.empresas.some((e) => e.valor === ctx.filial));
	if (!pessoa || !pessoa.completa) return [item(chave, titulo, 'NEUTRO', 'Só é conferido para quem tem liberadas todas as empresas deste CNPJ.')];
	const linhas = await b.consultar(`SELECT ID id, SITUACAO situacao, DATE_FORMAT(DATA_TRANSMISSAO, '%Y-%m-%d') data, OPCOES opcoes FROM ${PRI()}.sped_contrib_geracao WHERE RAIZ_CNPJ = :raiz AND ANO = :ano AND MES = :mesNumero ORDER BY ID DESC`,
		{ ...ctx, raiz: pessoa.raiz }).catch((e) => { if (semTabela(e)) return []; throw e; });
	const enviado = linhas.find((g) => g.situacao === 'TRANSMITIDA');
	if (enviado) return [transmitido(chave, titulo, enviado.data)];
	if (ctx.simples && !linhas.length) return [item(chave, titulo, 'NEUTRO', 'Não se aplica ao Simples Nacional.')];
	let opcoes = {};
	try { opcoes = JSON.parse((linhas[0] && linhas[0].opcoes) || '{}'); } catch (e) { /* opções ilegíveis: usa as padrão */ }
	try {
		const validado = regras.itemSped(chave, titulo, await require('../../sped_contribuicoes/execucao').validar(req, { filial: ctx.filial, ano: ctx.ano, mes: ctx.mesNumero, opcoes }));
		return [validado, ...await semArquivo(chave, titulo, linhas.some((g) => g.situacao === 'CONCLUIDA'), 'C', ctx)];
	} catch (e) {
		if (e.tipo === 'leiaute') return [item(chave, titulo, 'NEUTRO', 'Não há PIS/COFINS neste mês.')];
		if (e.tipo === 'invalido') return [item(chave, titulo, 'GRAVE', e.message, { quantidade: 1 })];
		throw e;
	}
}

/** Bloco → permissão da tela de origem, itens que ele devolve (para o BLOQUEADO) e a rotina. */
const BLOCOS = {
	documentos: { codigo: '368.01', itens: [['sem_autorizacao', 'Documentos sem autorização'], ['xml_emitidos', 'XML dos documentos emitidos'], ['xml_recebidos', 'XML das notas recebidas']], montar: documentos },
	numeracao: { codigo: '368.01', itens: [['numeracao', 'Numeração das notas']], montar: numeracao },
	espelho: { codigo: '382.01', itens: [['espelho_pendente', 'Espelho fiscal: documentos fora do espelho'], ['espelho_diferente', 'Espelho fiscal: diferenças com o faturamento'], ['espelho_auditoria', 'Espelho fiscal: auditoria das notas']], montar: espelho },
	ciap: { codigo: '398.01', itens: [['ciap', 'CIAP']], montar: ciap },
	bloco_k: { codigo: '1067.01', itens: [['bloco_k', 'Estoque do bloco K']], montar: blocoK },
	sped_fiscal: { codigo: '383.01', itens: [['sped_fiscal', 'SPED Fiscal']], montar: spedFiscal },
	sped_contribuicoes: { codigo: '383.01', itens: [['sped_contribuicoes', 'SPED PIS/COFINS']], montar: spedContribuicoes },
};

/** Empresa e mês pedidos (q: { filial, mes 'AAAA-MM' }), conferidos. */
async function lerPedido(req, q, hoje = hojeSP()) {
	const mes = String(q.mes || '');
	if (!area.mesValido(mes)) throw new ErroConferencia(422, 'Informe o mês no formato AAAA-MM.');
	if (mes > hoje.slice(0, 7)) throw new ErroConferencia(422, 'Escolha um mês que já começou.');
	const filial = n(q.filial);
	if (!filial) throw new ErroConferencia(422, 'Escolha a empresa.');
	if (!(await filiais.liberada(req, filial))) throw new ErroConferencia(404, 'Empresa não encontrada.');
	const [e] = await b.consultar(`SELECT FILIAL filial, TRIM(REGIME_TRIBUT) regime FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { filial });
	if (!e) throw new ErroConferencia(404, 'Empresa não encontrada.');
	return { filial, mes, hoje, ano: n(mes.slice(0, 4)), mesNumero: n(mes.slice(5, 7)), de: `${mes}-01`, ate: area.ultimoDia(mes), simples: area.ehSimples(e.regime) };
}

/** Itens de um bloco. pode(codigo) → Promise<boolean>. */
async function conferir(req, bloco, q, pode, hoje) {
	const def = Object.prototype.hasOwnProperty.call(BLOCOS, bloco) ? BLOCOS[bloco] : null;
	if (!def) throw new ErroConferencia(404, 'Item da conferência não encontrado.');
	const ctx = await lerPedido(req, q, hoje);
	const itens = await pode(def.codigo) ? await def.montar(req, ctx) : def.itens.map(([chave, titulo]) => regras.bloqueado(chave, titulo, def.codigo));
	return { bloco, filial: ctx.filial, mes: ctx.mes, mes_atual: ctx.mes === ctx.hoje.slice(0, 7), itens };
}

module.exports = { BLOCOS, conferir, lerPedido, ErroConferencia, regras };
