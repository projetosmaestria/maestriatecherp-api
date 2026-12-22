const { QueryTypes } = require('sequelize');
const principal = require('../../../databases/sq_principal');
const regras = require('./regras');
const tags = require('./tags');
const modelos = require('./modelos');
const { DOCUMENTOS, definicao } = require('./documentos');

/*
 * Textos dos documentos configurados por empresa: leitura, gravação, prévia com dados de exemplo e montagem com os dados
 * reais. O texto fica nas mesmas colunas do SAX desktop (principal.empresas), então vale nos dois.
 */

class ErroTexto extends Error {
	constructor(status, mensagens) {
		const erros = [].concat(mensagens);
		super(erros.join(' '));
		this.status = status;
		this.erros = erros;
	}
}

const SEM_COLUNA = 'Esta base ainda não tem os campos desta configuração: atualize o banco pelo MaestriaTech desktop ou peça ao suporte.';
const semColuna = (erro) => (erro && (erro.original || erro).errno) === 1054;
const letra = (v) => String(v ?? '').trim().toUpperCase();

async function consultar(sql, replacements, transaction) {
	try {
		return await principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
	} catch (erro) {
		if (semColuna(erro)) throw new ErroTexto(409, SEM_COLUNA);
		throw erro;
	}
}

/** Texto configurado da empresa (null quando a empresa não existe). */
async function ler(documento, filial, { transaction, travar = false } = {}) {
	const { colunas } = DOCUMENTOS[documento];
	const campos = Object.entries(colunas).map(([campo, coluna]) => `${coluna} ${campo}`).join(', ');
	const [linha] = await consultar(`SELECT ${campos} FROM empresas WHERE FILIAL = :filial LIMIT 1${travar ? ' FOR UPDATE' : ''}`, { filial }, transaction);
	if (!linha) return null;
	const texto = regras.doBanco(linha.texto);
	return {
		documento, filial: Number(filial), texto, forma: letra(linha.forma) === 'M' ? 'M' : 'H', configurado: texto.trim() !== '',
		...(colunas.formulario_razao ? { formulario_razao: letra(linha.formulario_razao) === 'S' } : {}),
	};
}

/** Valida e grava o texto (vazio = sem texto configurado). Devolve { antes, depois }. */
async function gravar(documento, filial, corpo = {}) {
	const { colunas } = DOCUMENTOS[documento];
	const dados = { forma: letra(corpo.forma), texto: String(corpo.texto ?? '') };
	const erros = regras.problemas(dados);
	if (erros.length) throw new ErroTexto(422, erros);
	const valores = { forma: dados.forma, texto: dados.texto.trim() ? regras.paraBanco(dados.texto) : Buffer.alloc(0) };
	// O formulário razão só vale para a impressora matricial
	if (colunas.formulario_razao) valores.formulario_razao = dados.forma === 'M' && corpo.formulario_razao === true ? 'S' : 'N';
	return principal.transaction(async (transaction) => {
		const antes = await ler(documento, filial, { transaction, travar: true });
		if (!antes) throw new ErroTexto(404, 'Empresa não encontrada.');
		const atribuicoes = Object.keys(valores).map((campo) => `${colunas[campo]} = :${campo}`).join(', ');
		await principal.query(`UPDATE empresas SET ${atribuicoes} WHERE FILIAL = :filial`, { replacements: { ...valores, filial }, transaction });
		return { antes, depois: await ler(documento, filial, { transaction }) };
	});
}

const opcoesDasTags = (grupos, forma) => ({ forma, direita: tags.alinhadasDireita(grupos), tamanho: grupos === tags.grupos.notificacao_tarefa ? 3 : 2 });

/** Troca as tags do texto pelos valores do documento (itens: linhas repetidas do holerite). */
const preencher = (tipo, { forma, texto }, valores, itens = []) => regras.montar(texto, valores, { ...opcoesDasTags(tags.grupos[tipo], forma), itens });

/** Prévia com dados de exemplo e as tags que o documento não tem (elas saem como foram digitadas). */
function previa(tipo, corpo = {}) {
	const grupos = tags.grupos[tipo];
	const forma = letra(corpo.forma) === 'M' ? 'M' : 'H';
	const texto = String(corpo.texto ?? '').slice(0, regras.LIMITE_BYTES);
	const valores = { ...tags.exemplos(grupos), ...(forma === 'M' ? { K1: '' } : {}) };
	const itens = tipo === 'holerite' ? tags.ITENS_EXEMPLO.map(tags.valoresItem) : [];
	return {
		forma, texto: preencher(tipo, { forma, texto }, valores, itens),
		tags_desconhecidas: regras.desconhecidas(texto, tags.codigos(grupos), opcoesDasTags(grupos, forma).tamanho),
	};
}

/** O que o editor precisa: tags por grupo, formatos e o texto sugerido. */
const editor = (tipo) => ({ tags: tags.paraTela(tags.grupos[tipo]), formas: regras.FORMAS, sugestao: modelos[tipo], limite_bytes: regras.LIMITE_BYTES });

/** Documento da empresa com os dados reais: { configurado, forma, texto }; sem texto configurado, texto vazio. */
async function montar(documento, filial, valores, itens = []) {
	const cfg = await ler(documento, filial);
	if (!cfg || !cfg.configurado) return { configurado: false, forma: 'H', texto: '' };
	return { configurado: true, forma: cfg.forma, texto: preencher(documento, cfg, valores, itens) };
}

module.exports = { ErroTexto, definicao, ler, gravar, previa, editor, preencher, montar, modelos };
