const crypto = require('crypto');
const b = require('../../fiscal/dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const auditoria = require('../../../utils/auditoria');
const filiais = require('../../../utils/filiais_usuario');
const { tamanhoMaximo, maxPacote } = require('../../vendas/anexos_venda');
const consulta = require('./consulta');
const avisos = require('./avisos');
const regras = require('./regras');

/*
 * Documentos com o contador: gravação e log de alterações (docs/contador/01_decisoes.md, etapa 6, entrega 3). Só o lado que
 * enviou altera ou exclui. O log dos documentos de folha não leva título, observação nem nome de arquivo: quem consulta o log
 * pode não ter a permissão da folha.
 */

const { ErroDocumento } = regras;
const PRI = () => bancoEmpresa.banco('principal');
const n = (v) => Number(v) || 0;
const ROTULOS = { empresa: 'Empresa', categoria: 'Categoria', titulo: 'Título', mes: 'Mês', validade: 'Validade', observacao: 'Observação', lado: 'Quem enviou', arquivos: 'Arquivos' };
const RESERVADO = '(documento de folha)';
const nomes = (lista) => lista.map((a) => a.nome).join(', ');
/** O que vai para o log. `reservar` também quando só o antes ou só o depois é de folha. */
const paraLog = (d, arquivos, reservar) => ({
	empresa: d.empresa || d.filial, categoria: regras.CATEGORIAS[d.categoria], titulo: reservar ? RESERVADO : d.titulo, mes: d.mes || '', validade: d.validade || '',
	observacao: reservar ? '' : d.observacao || '', lado: regras.LADOS[d.lado], arquivos: reservar ? `${arquivos.length} arquivo(s)` : nomes(arquivos),
});
function registrar(req, codigo, acao, antes, depois) {
	const reservar = [antes, depois].some((x) => x && regras.restrita(x.d.categoria));
	const log = (x) => (x ? paraLog(x.d, x.arquivos, reservar) : null);
	const a = log(antes);
	const p = log(depois);
	if (reservar && a && p) { // o log diz que mudou, sem dizer o quê
		if (antes.d.titulo !== depois.d.titulo) p.titulo = `${RESERVADO}, título alterado`;
		if ((antes.d.observacao || '') !== (depois.d.observacao || '')) p.observacao = 'alterada';
		if (depois.trocou) p.arquivos = `${depois.arquivos.length} arquivo(s), substituídos`;
	}
	return auditoria.registrar(req, { tabela: 'contador_documento', entidade: 'Documento com o contador', registroId: n(codigo), acao, antes: a, depois: p, rotulos: ROTULOS, descricao: reservar ? 'Documento de folha' : (depois || antes).d.titulo });
}
const semEstrutura = (e) => { if (consulta.semTabela(e)) throw new ErroDocumento(409, 'O banco de dados ainda não foi atualizado para os documentos. Avise o suporte.'); throw e; };
const limiteArquivo = async () => Math.min(regras.LIMITE, tamanhoMaximo(await maxPacote()));
const invalido = (erros) => { if (erros.length) throw new ErroDocumento(422, erros.join('<br>'), { erros }); };

async function gravarArquivos(req, codigo, arquivos, t) {
	for (const a of arquivos) {
		await b.inserir(`INSERT INTO ${PRI()}.contador_arquivo (DOCUMENTO_ID, NOME, TAMANHO, SHA256, ARQUIVO, ID_USUARIO, DATA_INCLUSAO) VALUES (:codigo, :nome, :tamanho, :sha, :conteudo, :usuario, NOW())`,
			{ codigo, nome: a.nome, tamanho: a.conteudo.length, sha: crypto.createHash('sha256').update(a.conteudo).digest('hex'), conteudo: a.conteudo, usuario: n(req.userId) || null }, t);
	}
}
/** Só o lado que enviou: o outro consulta e baixa. */
const motivoDoLado = (req, d) => (regras.ladoDe(req) === d.lado ? '' : `foi enviado ${d.lado === 'CONTADOR' ? 'pelo contador' : 'pela empresa'}`);
const exigirFolha = async (req, categoria) => { if (regras.restrita(categoria) && !(await consulta.veFolha(req))) throw consulta.semFolha(); };

/** Envia: { filial, categoria, titulo, mes, validade, observacao, arquivos }. O outro lado é avisado. */
async function enviar(req, corpo = {}) {
	const { linha, arquivos, erros } = regras.lerDocumento(corpo, { limite: await limiteArquivo() });
	const filial = n(corpo.filial);
	await exigirFolha(req, linha.CATEGORIA);
	invalido([...(filial ? [] : ['Escolha a empresa.']), ...erros]);
	if (!(await filiais.liberada(req, filial))) throw new ErroDocumento(404, 'Empresa não encontrada ou não liberada para você.');
	const codigo = await b.emTransacao(null, async (t) => {
		const id = n(await b.inserir(`INSERT INTO ${PRI()}.contador_documento (FILIAL, CATEGORIA, TITULO, COMPETENCIA, VALIDADE, OBSERVACAO, LADO, ID_USUARIO, DATA_INCLUSAO) VALUES (:filial, :CATEGORIA, :TITULO, :COMPETENCIA, :VALIDADE, :OBSERVACAO, :lado, :usuario, NOW())`,
			{ ...linha, filial, lado: regras.ladoDe(req), usuario: n(req.userId) || null }, t));
		await gravarArquivos(req, id, arquivos, t);
		return id;
	}).catch(semEstrutura);
	const d = await consulta.lerLinha(req, codigo);
	await registrar(req, codigo, 'I', null, { d, arquivos });
	return { codigo, avisados: await avisos.envio(d, { lado: d.lado, usuario: req.userId }) };
}

/** Altera os dados. Com `arquivos`, os novos substituem os anteriores. A empresa não muda. */
async function alterar(req, id, corpo = {}) {
	const limite = await limiteArquivo();
	const { antes, arquivosAntes, arquivos } = await b.emTransacao(null, async (t) => {
		const atual = await consulta.lerLinha(req, id, t);
		const motivo = motivoDoLado(req, atual);
		if (motivo) throw new ErroDocumento(409, `O documento ${motivo}. Só quem enviou pode alterar.`);
		const lido = regras.lerDocumento(corpo, { limite, atual });
		await exigirFolha(req, lido.linha.CATEGORIA);
		invalido(lido.erros);
		const anteriores = await consulta.lerArquivos(id, t);
		await b.executar(`UPDATE ${PRI()}.contador_documento SET CATEGORIA = :CATEGORIA, TITULO = :TITULO, COMPETENCIA = :COMPETENCIA, VALIDADE = :VALIDADE, OBSERVACAO = :OBSERVACAO WHERE ID = :id`, { ...lido.linha, id: n(id) }, t);
		if (lido.arquivos.length) {
			await b.executar(`DELETE FROM ${PRI()}.contador_arquivo WHERE DOCUMENTO_ID = :id`, { id: n(id) }, t);
			await gravarArquivos(req, n(id), lido.arquivos, t);
		}
		return { antes: atual, arquivosAntes: anteriores, arquivos: lido.arquivos };
	}).catch(semEstrutura);
	const d = await consulta.lerLinha(req, id);
	await registrar(req, id, 'A', { d: antes, arquivos: arquivosAntes }, { d, arquivos: arquivos.length ? arquivos : arquivosAntes, trocou: arquivos.length > 0 });
	return { codigo: n(id) };
}

/** Exclui os documentos e os arquivos deles, todos ou nenhum. */
async function excluir(req, codigos) {
	const ids = [...new Set((Array.isArray(codigos) ? codigos : [codigos]).map(Number).filter((x) => x > 0))].sort((x, y) => x - y);
	if (!ids.length) throw new ErroDocumento(422, 'Escolha os documentos.');
	const excluidos = await b.emTransacao(null, async (t) => {
		const l = [];
		for (const id of ids) { const d = await consulta.lerLinha(req, id, t); l.push({ d, arquivos: await consulta.lerArquivos(id, t) }); }
		const presos = l.filter((x) => motivoDoLado(req, x.d));
		if (presos.length) throw new ErroDocumento(409, `Nenhum documento foi excluído:<br>${presos.map(({ d }) => `${d.titulo} (${n(d.codigo)}): ${motivoDoLado(req, d)}. Só quem enviou pode excluir.`).join('<br>')}`, { impedem: presos.map(({ d }) => n(d.codigo)) });
		await b.executar(`DELETE FROM ${PRI()}.contador_documento WHERE ID IN (:ids)`, { ids }, t);
		return l;
	}).catch(semEstrutura);
	for (const x of excluidos) await registrar(req, x.d.codigo, 'E', x, null);
	return { excluidos: excluidos.length };
}

module.exports = { ...consulta, enviar, alterar, excluir, regras, ErroDocumento };
