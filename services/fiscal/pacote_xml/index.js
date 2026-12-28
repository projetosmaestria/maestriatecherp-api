const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const archiver = require('archiver');
const leitura = require('./leitura');
const planilha = require('./planilha');
const regras = require('./regras');

/*
 * Pacote mensal de XML (docs/contador/01_decisoes.md, etapa 3): um .zip por empresa e mês com todos os XML guardados no SAX,
 * separados por tipo, com cancelamentos, cartas de correção e inutilizações, e a planilha do que há e do que faltou.
 * Só lê: não marca as notas como exportadas nem consulta a SEFAZ.
 *   regras.js     situação, arquivos e motivos (puras)      leitura.js   consultas, em lotes
 *   planilha.js   a relação dos documentos                  envio.js     envio automático (cron.js)
 */

const hojeSP = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const agoraSP = () => new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });

const pasta = () => path.join(os.tmpdir(), 'saxweb_pacote_xml');
const ABANDONADO_MS = 6 * 3600 * 1000;

/** Arquivos que sobraram de uma geração interrompida. */
function limparAbandonados() {
	for (const nome of fs.readdirSync(pasta())) {
		const c = path.join(pasta(), nome);
		try { if (/^[0-9a-f-]{36}\.zip$/.test(nome) && fs.statSync(c).mtimeMs < Date.now() - ABANDONADO_MS) fs.unlinkSync(c); } catch (e) { /* outro processo já apagou */ }
	}
}

/** .zip gravado em disco; incluir() espera o arquivo ser compactado, para o mês não ficar na memória. */
function abrirZip() {
	fs.mkdirSync(pasta(), { recursive: true, mode: 0o700 });
	limparAbandonados();
	const caminho = path.join(pasta(), `${crypto.randomUUID()}.zip`);
	const saida = fs.createWriteStream(caminho, { mode: 0o600 });
	const zip = archiver('zip', { zlib: { level: 6 } });
	const usados = new Set();
	let falhar;
	const falha = new Promise((_ok, r) => { falhar = r; });
	falha.catch(() => {});
	saida.on('error', falhar);
	zip.on('error', falhar);
	const gravado = new Promise((ok) => { saida.on('close', ok); });
	zip.pipe(saida);
	return {
		caminho,
		async incluir(arquivos) {
			if (!arquivos.length) return;
			let faltam = arquivos.length;
			const prontos = new Promise((ok) => {
				const contar = () => { faltam -= 1; if (!faltam) { zip.off('entry', contar); ok(); } };
				zip.on('entry', contar);
			});
			for (const a of arquivos) zip.append(Buffer.isBuffer(a.conteudo) ? a.conteudo : Buffer.from(a.conteudo, 'utf8'), { name: a.pasta ? regras.caminhoLivre(usados, a) : a.nome });
			await Promise.race([prontos, falha]);
		},
		async fechar() {
			await Promise.race([zip.finalize(), falha]);
			await Promise.race([gravado, falha]);
			return fs.statSync(caminho).size;
		},
		descartar() {
			zip.destroy();
			saida.destroy();
			fs.rmSync(caminho, { force: true });
		},
	};
}

const lotes = (lista) => Array.from({ length: Math.ceil(lista.length / leitura.LOTE) }, (_v, i) => lista.slice(i * leitura.LOTE, (i + 1) * leitura.LOTE));

/**
 * Monta o pacote. pedido: { filial, mes, recebidas }; ctx: { visivelNotas, completa }; arquivo = false só confere (aviso no sino e conferência do mês).
 * Devolve { empresa, mes, nome, caminho, tamanho, resumo, descartar } (sem o arquivo: caminho nulo e `linhas`, documento a documento). Quem chama descarta.
 */
async function montar({ filial, mes, recebidas = false }, ctx, { arquivo = true, hoje = hojeSP() } = {}) {
	const periodo = { filial: Number(filial) || 0, ...regras.conferirMes(mes, hoje) };
	const empresa = await leitura.empresa(periodo.filial);
	if (!empresa) throw new regras.ErroPacote(404, 'Empresa não encontrada.');
	const zip = arquivo ? abrirZip() : null;
	try {
		const linhas = [];
		const registrar = async (docs, arquivosDe) => {
			const novos = [];
			for (const d of docs) {
				const r = arquivosDe(d);
				novos.push(...r.arquivos);
				const { classe, ...resto } = d;
				linhas.push({ ...resto, situacao: classe, no_pacote: r.arquivos.length > 0, falta: r.falta || '', aviso: r.aviso || '' });
			}
			if (zip) await zip.incluir(novos);
		};
		for (const lote of lotes(await leitura.proprios(periodo, ctx))) {
			const xmls = await leitura.xmlsProprios(lote);
			await registrar(lote, (d) => regras.arquivosProprio(d, xmls.get(d)));
		}
		if (recebidas) {
			for (const lote of lotes(await leitura.recebidos(periodo, ctx))) {
				const xmls = await leitura.xmlsRecebidos(lote, periodo.filial, ctx);
				await registrar(lote, (d) => regras.arquivosRecebido(d, xmls.get(d)));
			}
		}
		const inutilizacoes = await leitura.inutilizacoes(periodo);
		const resumo = regras.resumir(linhas, inutilizacoes);
		if (!zip) return { empresa, mes: periodo.mes, nome: '', caminho: null, tamanho: 0, resumo, linhas, descartar: () => {} };

		await zip.incluir(inutilizacoes.filter((i) => i.xml).map((i) => ({
			pasta: `${regras.PASTAS[i.modelo] || i.tipo}/Inutilizacoes`, nome: `${`${i.serie_nome || 'serie'}-${i.inicio}-a-${i.fim}`.replace(/[^\w.-]+/g, '_')}-inutilizacao.xml`, conteudo: i.xml,
		})));
		const observacoes = [
			'Os XML são os guardados no MaestriaTech. O pacote não consulta a SEFAZ nem marca as notas como exportadas.',
			'Os documentos emitidos entram pela data de emissão, e as inutilizações, pela data em que foram feitas.',
			'Nota cancelada depois da geração deste pacote só aparece como cancelada num pacote novo.',
			...(recebidas ? ['Recebidos: as notas lançadas com entrada no mês e as que chegaram da SEFAZ com emissão no mês.'] : []),
			...(ctx.completa ? [] : ['ATENÇÃO: este pacote só tem as notas que o usuário que o gerou pode ver, e não todas as da empresa.']),
			...(periodo.mes === hoje.slice(0, 7) ? ['ATENÇÃO: o mês ainda não terminou quando o pacote foi gerado.'] : []),
		];
		await zip.incluir([{ nome: planilha.NOME, conteudo: planilha.gerar({ empresa, mes: periodo.mes, geradoEm: agoraSP(), linhas, inutilizacoes, resumo, observacoes }) }]);
		const tamanho = await zip.fechar();
		return { empresa, mes: periodo.mes, nome: regras.nomePacote(empresa, periodo.mes), caminho: zip.caminho, tamanho, resumo: { ...resumo, parcial: !ctx.completa }, descartar: () => fs.rmSync(zip.caminho, { force: true }) };
	} catch (e) {
		if (zip) zip.descartar();
		throw e;
	}
}

module.exports = { montar, regras, hojeSP };
