/*
 * Regras sem banco das fotos, anexos e produtos que o cliente possui (controllers/geral/cliente_arquivos.js),
 * separadas para os testes (test/geral/cliente_arquivos.test.js).
 *
 * Como o SAX desktop grava (_Shared/CADCLIENTES.pas e _Shared/CadProdClie.pas):
 *   - anexos_cliente: TIPO_ARQUIVO é a extensão em maiúsculas com ponto ('.PDF', '.JPG'), NOME_ARQUIVO é
 *     "<cliente>-<descrição><extensão>" e TIPO_ARMAZENAMENTO 'BANCO' (conteúdo em BLOB_ANEXO) ou 'CAMINHO'
 *     (arquivo na pasta CLIENTES ao lado do executável, no computador que incluiu: PATH_ANEXO + NOME_ARQUIVO);
 *   - prod_clie: descrição obrigatória; modelo, voltagem, cor, acessório, observações e defeito obrigatórios
 *     pelos parâmetros *_PRODCLIE_OBRIGATORIO; com PRODUTO_CLIENTE_ORDEM_SERVICO = 'MAQUINA' o item é ligado a
 *     uma máquina e a uma marca (PRODUTO = 0), senão a um produto (MAQUINA_ID e MARCA_ID nulos).
 */

const TAMANHO_MAXIMO = 5 * 1024 * 1024;

// Anexos aceitos: PDF, imagens e documentos do Word/Excel (a coluna TIPO_ARQUIVO do desktop cita Word, PDF e imagem)
const TIPOS_ANEXO = {
	'.PDF': 'application/pdf',
	'.JPG': 'image/jpeg',
	'.JPEG': 'image/jpeg',
	'.PNG': 'image/png',
	'.WEBP': 'image/webp',
	'.GIF': 'image/gif',
	'.DOC': 'application/msword',
	'.XLS': 'application/vnd.ms-excel',
	'.DOCX': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	'.XLSX': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
const FORMATOS_ANEXO = 'PDF, JPG, PNG, WEBP, GIF, DOC, DOCX, XLS ou XLSX';

/** Assinatura do conteúdo: pdf | jpeg | png | gif | webp | ole (doc/xls) | zip (docx/xlsx) | null. */
function assinatura(buffer) {
	if (!Buffer.isBuffer(buffer) || buffer.length < 8) return null;
	if (buffer.slice(0, 5).toString('latin1') === '%PDF-') return 'pdf';
	if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpeg';
	if (buffer.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
	if (buffer.slice(0, 3).toString('latin1') === 'GIF') return 'gif';
	if (buffer.length >= 12 && buffer.slice(0, 4).toString('latin1') === 'RIFF' && buffer.slice(8, 12).toString('latin1') === 'WEBP') return 'webp';
	if (buffer.slice(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) return 'ole';
	if (buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) return 'zip';
	return null;
}

const extensaoDe = (nome) => {
	const m = /\.([A-Za-z0-9]{1,5})$/.exec(String(nome || '').trim());
	return m ? `.${m[1].toUpperCase()}` : '';
};

/**
 * Tipo do anexo pelo conteúdo, conferido com a extensão do nome: { ext, mime } ou null quando o formato não é aceito
 * (ou o conteúdo não bate com a extensão, ex.: um .exe renomeado para .pdf).
 */
function tipoAnexo(buffer, nomeOriginal) {
	const a = assinatura(buffer);
	const ext = extensaoDe(nomeOriginal);
	const porAssinatura = { pdf: ['.PDF'], jpeg: ['.JPG', '.JPEG'], png: ['.PNG'], gif: ['.GIF'], webp: ['.WEBP'], ole: ['.DOC', '.XLS'], zip: ['.DOCX', '.XLSX'] }[a];
	if (!porAssinatura) return null;
	// Imagens e PDF valem pelo conteúdo mesmo com a extensão trocada; Word/Excel dependem da extensão (mesma assinatura)
	const escolhida = porAssinatura.includes(ext) ? ext : (['ole', 'zip'].includes(a) ? '' : porAssinatura[0]);
	if (!escolhida) return null;
	return { ext: escolhida, mime: TIPOS_ANEXO[escolhida] };
}

/** MIME de um anexo gravado (pela extensão de TIPO_ARQUIVO ou pelo conteúdo). */
function mimeAnexo(tipoArquivo, buffer) {
	const ext = String(tipoArquivo || '').trim().toUpperCase();
	if (TIPOS_ANEXO[ext]) return TIPOS_ANEXO[ext];
	if (TIPOS_ANEXO[`.${ext}`]) return TIPOS_ANEXO[`.${ext}`];
	const a = assinatura(buffer);
	return { pdf: 'application/pdf', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' }[a] || 'application/octet-stream';
}

const limparNome = (t) => String(t || '').replace(/[\\/:*?"<>|\r\n\t]/g, ' ').replace(/\s+/g, ' ').trim();

/** NOME_ARQUIVO como o desktop: "<cliente>-<descrição><extensão>", até 100 caracteres. */
function nomeArquivoAnexo(cliente, descricao, ext) {
	const base = `${Number(cliente)}-${limparNome(descricao)}`;
	return `${base.slice(0, 100 - ext.length)}${ext}`;
}

/** Nome para o download: o NOME_ARQUIVO gravado ou "<descrição><extensão>". */
function nomeDownload(anexo) {
	const nome = limparNome(anexo.nome_arquivo);
	if (nome) return nome;
	const ext = String(anexo.tipo_arquivo || '').trim();
	return `${limparNome(anexo.descricao) || 'anexo'}${ext.startsWith('.') ? ext.toLowerCase() : ''}`;
}

/** Caminho completo de um anexo gravado no computador (CAMINHO), como o desktop monta para abrir. */
function caminhoAnexo(anexo) {
	const pasta = String(anexo.path_anexo || '').trim();
	const nome = String(anexo.nome_arquivo || '').trim();
	if (!pasta) return nome;
	return /[\\/]$/.test(pasta) ? pasta + nome : `${pasta}\\${nome}`;
}

/** Nome do arquivo das fotos gravadas pelo SAX Web na pasta de fotos (modo "caminho"): cliente-<código>-<marca>.jpg. */
function nomeArquivoFoto(cliente, marca = Date.now()) {
	return `cliente-${Number(cliente)}-${marca}.jpg`;
}
/** Só as fotos com o nome dado pelo SAX Web são apagadas da pasta (as do desktop podem ser usadas por outro cadastro). */
function arquivoFotoDoCliente(nome, cliente) {
	return new RegExp(`^cliente-${Number(cliente)}-\\d+\\.jpg$`).test(String(nome || ''));
}

// ---------- Produtos que o cliente possui ----------

const CAMPOS_PRODUTO = {
	descricao: { coluna: 'DESCRICAO', rotulo: 'Descrição', max: 100 },
	patrimonio: { coluna: 'PATRIMONIO', rotulo: 'Patrimônio', max: 50 },
	serie: { coluna: 'SERIE', rotulo: 'Série', max: 50 },
	modelo: { coluna: 'MODELO', rotulo: 'Modelo', max: 100, parametro: 'MODELO_PRODCLIE_OBRIGATORIO' },
	voltagem: { coluna: 'VOLTAGEM', rotulo: 'Voltagem', max: 20, parametro: 'VOLTAGEM_PRODCLIE_OBRIGATORIO' },
	cor: { coluna: 'COR', rotulo: 'Cor', max: 50, parametro: 'COR_PRODCLIE_OBRIGATORIO' },
	acessorio: { coluna: 'ACESSORIO', rotulo: 'Acessório', max: 100, parametro: 'ACESSORIO_PRODCLIE_OBRIGATORIO' },
	observacao_cliente: { coluna: 'OBSERVACAO_CLIENTE', rotulo: 'Observação do cliente', max: 200, parametro: 'OBSCLIENTE_PRODCLIE_OBRIGATORIO' },
	observacao_oficina: { coluna: 'OBSERVACAO_OFICINA', rotulo: 'Observação da oficina', max: 200, parametro: 'OBSOFICINA_PRODCLIE_OBRIGATORIO' },
	defeito: { coluna: 'DEFEITO', rotulo: 'Defeito', max: 500, parametro: 'DEFEITO_PRODCLIE_OBRIGATORIO' },
};
const PARAMETROS_PRODUTO = ['PRODUTO_CLIENTE_ORDEM_SERVICO', ...Object.values(CAMPOS_PRODUTO).map((c) => c.parametro).filter(Boolean)];

/** Regras dos parâmetros (linha de principal.parametros): { modo: 'PRODUTO'|'MAQUINA', obrigatorios: [campos] }. */
function regrasProduto(parametros = {}) {
	const p = parametros || {};
	return {
		modo: String(p.PRODUTO_CLIENTE_ORDEM_SERVICO || '').trim().toUpperCase() === 'MAQUINA' ? 'MAQUINA' : 'PRODUTO',
		obrigatorios: ['descricao', ...Object.entries(CAMPOS_PRODUTO)
			.filter(([, c]) => c.parametro && String(p[c.parametro] || '').trim().toUpperCase() === 'S').map(([k]) => k)],
	};
}

const inteiro = (v) => {
	const n = parseInt(String(v ?? '').replace(/\D/g, ''), 10);
	return Number.isFinite(n) && n > 0 ? n : 0;
};

/**
 * Confere o corpo de um produto que o cliente possui. Textos como o usuário digitou (sem forçar maiúsculas), só
 * aparados. Devolve { dados, erros }; dados.produto/maquina/marca são códigos (0 = sem vínculo).
 */
function validarProduto(corpo, regras) {
	const b = corpo || {};
	const erros = [];
	const dados = {};
	for (const [campo, def] of Object.entries(CAMPOS_PRODUTO)) {
		const valor = String(b[campo] ?? '').replace(/\r\n/g, '\n').trim();
		if (valor.length > def.max) erros.push(`${def.rotulo}: até ${def.max} caracteres.`);
		dados[campo] = valor;
	}
	dados.produto = regras.modo === 'PRODUTO' ? inteiro(b.produto) : 0;
	dados.maquina = regras.modo === 'MAQUINA' ? inteiro(b.maquina) : 0;
	dados.marca = regras.modo === 'MAQUINA' ? inteiro(b.marca) : 0;
	return { dados, erros };
}

/** Obrigatórios (depois de a descrição poder vir do produto/máquina escolhido). */
function faltando(dados, regras) {
	return regras.obrigatorios.filter((c) => !String(dados[c] || '').trim()).map((c) => `Preencha o campo ${CAMPOS_PRODUTO[c].rotulo}.`);
}

module.exports = {
	TAMANHO_MAXIMO, TIPOS_ANEXO, FORMATOS_ANEXO, CAMPOS_PRODUTO, PARAMETROS_PRODUTO,
	assinatura, extensaoDe, tipoAnexo, mimeAnexo, nomeArquivoAnexo, nomeDownload, caminhoAnexo, limparNome,
	nomeArquivoFoto, arquivoFotoDoCliente, regrasProduto, validarProduto, faltando,
};
