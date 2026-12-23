const fs = require('fs');
const path = require('path');
const bancoEmpresa = require('../../utils/banco_empresa');
const notificacao = require('../../utils/notificacao');
const geracao = require('./geracao');
const leiaute = require('./leiaute');
const motor = require('./motor');
const validacao = require('./validacao');
const blocoE = require('./blocoE');
const { paraLatin1 } = require('./escritor');

/*
 * SPED Fiscal: geração em segundo plano (decisões 4, 10, 13 e 14 da etapa 2; parte 2c).
 *
 *   iniciar(req, { filial, ano, mes, finalidade, opcoes })  confere as regras (geracao.abrir: uma por período, substituto,
 *       transmitida), grava a geração em P e devolve { id } na hora; o motor roda depois da resposta (setImmediate, no
 *       contexto da requisição: mesma empresa/banco).
 *   processar(id, ...)  monta o arquivo (motor + validação prévia); com bloqueios a geração termina em E com a lista;
 *       sem eles, grava o arquivo em disco (Latin-1, CRLF) na pasta da empresa, fora da pasta pública
 *       (SPED_ARQUIVOS_PASTA do .env, por empresa com EMPRESA_<PREFIXO>_SPED_ARQUIVOS_PASTA; padrão
 *       <pasta da API>/uploads/sped_fiscal), em <prefixo>/<filial>/, e conclui (C) com o SHA-256, o tamanho, as linhas,
 *       os totais por registro, a apuração e os avisos. Avisa no sino (link accounting/sped_fiscal) nos dois casos.
 *
 * Saldo credor anterior: sem a opção, vem da geração concluída ou transmitida do mês anterior (TOTAIS.saldos).
 */

const LINK = 'accounting/sped_fiscal';
const doisDig = (n) => String(n).padStart(2, '0');

function pastaBase() {
	return path.resolve(bancoEmpresa.config('SPED_ARQUIVOS_PASTA') || path.join(__dirname, '..', '..', 'uploads', 'sped_fiscal'));
}

/** Caminho relativo (gravado em sped_geracao.ARQUIVO) -> absoluto, sem sair da pasta base. */
function caminhoAbsoluto(relativo) {
	const base = pastaBase();
	const abs = path.resolve(base, String(relativo || ''));
	if (!abs.startsWith(base + path.sep)) throw new Error('Caminho do arquivo inválido.');
	return abs;
}

function nomeArquivo(g, cnpj) {
	const fin = String(g.finalidade) === '1' ? 'SUBSTITUTO' : 'ORIGINAL';
	return `SPED_FISCAL_${String(cnpj || '').replace(/\W/g, '') || `EMPRESA${g.filial}`}_${g.ano}${doisDig(g.mes)}_${fin}_${g.id}.txt`;
}

/** Saldos credores do mês anterior (geração guardada), quando as opções não trazem. */
async function saldosAnteriores(filial, ano, mes, opcoes) {
	if (opcoes.saldoCredorAnterior !== undefined && opcoes.saldoCredorAnterior !== null && opcoes.saldoCredorAnterior !== '' && opcoes.saldosAnteriores) return opcoes;
	const ant = await geracao.anterior(filial, ano, mes).catch(() => null);
	const s = ant && ant.TOTAIS && ant.TOTAIS.saldos;
	if (!s) return opcoes;
	// Apurações em separado (1900): o saldo de cada uma entra na mesma, sem perder o que veio nas opções
	const sub = { ...(opcoes.subApuracoes || {}) };
	for (const [ind, valor] of Object.entries(s.subApuracoes || {})) sub[ind] = { saldoCredorAnterior: valor, ...(sub[ind] || {}) };
	return {
		...opcoes,
		...(Object.keys(sub).length ? { subApuracoes: sub } : {}),
		saldoCredorAnterior: opcoes.saldoCredorAnterior ?? s.icms ?? 0,
		saldosAnteriores: opcoes.saldosAnteriores || { st: s.st || {}, difal: s.difal || {}, fcp: s.fcp || {}, ipi: s.ipi || 0 },
		_saldosDaGeracao: ant.ID,
	};
}

function resumoBloqueios(bloqueios) {
	return bloqueios.slice(0, 20).map((b) => `- ${b.grupo}: ${b.mensagem}${b.quantidade > 1 ? ` (${b.quantidade})` : ''}${b.exemplos.length ? ` Ex.: ${b.exemplos.slice(0, 3).join('; ')}` : ''}`).join('\n');
}

/** Roda o motor e grava (chamado em segundo plano). */
async function processar(g, usuario, motorCtx = {}) {
	const periodoTxt = `${doisDig(g.mes)}/${g.ano}`;
	try {
		const opcoes = await saldosAnteriores(g.filial, g.ano, g.mes, g.opcoes || {});
		const v = await validacao.validar({ filial: g.filial, ano: g.ano, mes: g.mes, opcoes: { ...opcoes, finalidade: g.finalidade }, ...motorCtx });
		const r = v.resultado;
		if (v.bloqueios.length) {
			const msg = `O arquivo não foi gerado: ${v.bloqueios.length} problema(s) impedem a geração.\n${resumoBloqueios(v.bloqueios)}`;
			await geracao.falhar(g.id, JSON.stringify({ mensagem: msg, bloqueios: v.bloqueios, avisos: v.avisos }));
			if (usuario) await notificacao.criar(usuario, { tipo: 'SPED_FISCAL', titulo: `SPED Fiscal ${periodoTxt}: não gerado`, mensagem: msg.slice(0, 2000), link: LINK, situacao: 'E', registroTabela: 'sped_geracao', registroId: g.id }).catch(() => null);
			return { situacao: 'E', bloqueios: v.bloqueios };
		}
		const conteudo = paraLatin1(r.texto);
		const cnpj = (r.registros.find((x) => x.REG === '0000') || {}).CNPJ;
		const nome = nomeArquivo(g, cnpj);
		const relativo = path.join(String(bancoEmpresa.prefixo() || 'sax'), String(g.filial), nome);
		const destino = caminhoAbsoluto(relativo);
		fs.mkdirSync(path.dirname(destino), { recursive: true });
		fs.writeFileSync(destino, conteudo);
		const totais = { registros: r.totais, apuracao: r.apuracao, saldos: blocoE.saldosParaProxima(r.apuracao), avisos: v.avisos, resumo: r.resumo, saldosDaGeracao: opcoes._saldosDaGeracao || null };
		await geracao.concluir(g.id, { arquivo: relativo, nomeArquivo: nome, conteudo, qtdLinhas: r.qtdLinhas, totais,
			mensagem: v.avisos.length ? `${v.avisos.length} aviso(s) na validação.` : null });
		if (usuario) {
			await notificacao.criar(usuario, {
				tipo: 'SPED_FISCAL', titulo: `SPED Fiscal ${periodoTxt}: arquivo pronto`,
				mensagem: `Arquivo ${nome} gerado com ${r.qtdLinhas} linhas${v.avisos.length ? ` e ${v.avisos.length} aviso(s) para conferir` : ''}. Baixe em Contábil e Escrita > SPED Fiscal.`,
				link: LINK, situacao: 'C', registroTabela: 'sped_geracao', registroId: g.id,
			}).catch(() => null);
		}
		return { situacao: 'C', arquivo: relativo, linhas: r.qtdLinhas };
	} catch (erro) {
		console.error('[sped_fiscal] geração', g.id, erro);
		await geracao.falhar(g.id, JSON.stringify({ mensagem: `Erro na geração: ${erro.message}` })).catch(() => null);
		if (usuario) await notificacao.criar(usuario, { tipo: 'SPED_FISCAL', titulo: `SPED Fiscal ${periodoTxt}: erro na geração`, mensagem: String(erro.message).slice(0, 500), link: LINK, situacao: 'E', registroTabela: 'sped_geracao', registroId: g.id }).catch(() => null);
		return { situacao: 'E', erro: erro.message };
	}
}

/**
 * Abre a geração e dispara o processamento. dados = { filial, ano, mes, finalidade, perfil, opcoes }.
 * Devolve { id, idOriginal, tarefa } (tarefa = promessa do processamento; a rota não espera).
 */
async function iniciar(req, dados) {
	const { dtIni, dtFin } = motor.periodo(dados.ano, dados.mes);
	const codVer = leiaute.versaoPorData(dtIni);
	const opcoes = dados.opcoes || {};
	const g = { filial: Number(dados.filial), ano: Number(dados.ano), mes: Number(dados.mes), dtIni, dtFin, finalidade: String(dados.finalidade ?? '0'), perfil: opcoes.perfil || 'A', codVer, opcoes, usuario: Number(req.userId) || null };
	const { id, idOriginal } = await geracao.abrir(g);
	const usuario = Number(req.userId) || 0;
	const tarefa = new Promise((ok) => setImmediate(() => processar({ ...g, id }, usuario, dados.motorCtx || {}).then(ok, (e) => ok({ situacao: 'E', erro: e.message }))));
	return { id, idOriginal, tarefa };
}

/** Conteúdo do arquivo de uma geração concluída/transmitida (Buffer) e o nome. */
function lerArquivo(g) {
	if (!g || !g.ARQUIVO || !['C', 'T'].includes(g.SITUACAO)) return null;
	const abs = caminhoAbsoluto(g.ARQUIVO);
	if (!fs.existsSync(abs)) return { faltando: true };
	return { conteudo: fs.readFileSync(abs), nome: g.NOME_ARQUIVO || path.basename(abs) };
}

module.exports = { iniciar, processar, lerArquivo, pastaBase, caminhoAbsoluto, nomeArquivo, LINK };
