const r = require('../../services/geral/cliente_arquivos_regras');

const PDF = Buffer.from('%PDF-1.4\n%fake\n');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]);
const ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0, 0, 0]);
const EXE = Buffer.from('MZ\x90\x00\x03\x00\x00\x00\x04\x00', 'latin1');

describe('anexos do cliente', () => {
	test('tipo pelo conteúdo, conferido com a extensão', () => {
		expect(r.tipoAnexo(PDF, 'contrato.pdf')).toEqual({ ext: '.PDF', mime: 'application/pdf' });
		expect(r.tipoAnexo(PDF, 'contrato.txt')).toEqual({ ext: '.PDF', mime: 'application/pdf' });
		expect(r.tipoAnexo(JPG, 'foto.jpeg').ext).toBe('.JPEG');
		expect(r.tipoAnexo(JPG, 'foto').ext).toBe('.JPG');
		expect(r.tipoAnexo(PNG, 'a.png').ext).toBe('.PNG');
		expect(r.tipoAnexo(OLE, 'planilha.xls').ext).toBe('.XLS');
		expect(r.tipoAnexo(ZIP, 'texto.docx').ext).toBe('.DOCX');
	});
	test('recusa formatos fora da lista e Word/Excel sem extensão', () => {
		expect(r.tipoAnexo(EXE, 'programa.pdf')).toBeNull();
		expect(r.tipoAnexo(ZIP, 'arquivo.zip')).toBeNull();
		expect(r.tipoAnexo(OLE, 'arquivo')).toBeNull();
		expect(r.tipoAnexo(Buffer.alloc(0), 'a.pdf')).toBeNull();
	});
	test('nome do arquivo como o desktop e caminho do anexo no computador', () => {
		expect(r.nomeArquivoAnexo(12, 'Contrato social', '.PDF')).toBe('12-Contrato social.PDF');
		expect(r.nomeArquivoAnexo(12, 'x'.repeat(120), '.PDF')).toHaveLength(100);
		expect(r.caminhoAnexo({ path_anexo: 'C:\\SAX\\CLIENTES\\', nome_arquivo: '12-RG.PDF' })).toBe('C:\\SAX\\CLIENTES\\12-RG.PDF');
		expect(r.caminhoAnexo({ path_anexo: 'C:\\SAX\\CLIENTES', nome_arquivo: '12-RG.PDF' })).toBe('C:\\SAX\\CLIENTES\\12-RG.PDF');
		expect(r.nomeDownload({ nome_arquivo: '', descricao: 'RG', tipo_arquivo: '.PDF' })).toBe('RG.pdf');
		expect(r.mimeAnexo('.PDF')).toBe('application/pdf');
		expect(r.mimeAnexo('Word', PNG)).toBe('image/png');
	});
	test('só apaga da pasta as fotos com o nome do SAX Web', () => {
		expect(r.arquivoFotoDoCliente(r.nomeArquivoFoto(7, 123), 7)).toBe(true);
		expect(r.arquivoFotoDoCliente('cliente-7-123.jpg', 8)).toBe(false);
		expect(r.arquivoFotoDoCliente('fachada.jpg', 7)).toBe(false);
	});
});

describe('produtos que o cliente possui', () => {
	test('regras dos parâmetros', () => {
		expect(r.regrasProduto({})).toEqual({ modo: 'PRODUTO', obrigatorios: ['descricao'] });
		const g = r.regrasProduto({ PRODUTO_CLIENTE_ORDEM_SERVICO: 'MAQUINA', MODELO_PRODCLIE_OBRIGATORIO: 'S', DEFEITO_PRODCLIE_OBRIGATORIO: 's', COR_PRODCLIE_OBRIGATORIO: 'N' });
		expect(g.modo).toBe('MAQUINA');
		expect(g.obrigatorios).toEqual(['descricao', 'modelo', 'defeito']);
	});
	test('textos como digitados, tamanhos e vínculos conforme o modo', () => {
		const regras = r.regrasProduto({ MODELO_PRODCLIE_OBRIGATORIO: 'S' });
		const { dados, erros } = r.validarProduto({ descricao: '  Furadeira de Impacto ', serie: 'ab-12', produto: '15', maquina: 3, voltagem: 'x'.repeat(21) }, regras);
		expect(dados.descricao).toBe('Furadeira de Impacto');
		expect(dados.serie).toBe('ab-12');
		expect(dados.produto).toBe(15);
		expect(dados.maquina).toBe(0);
		expect(erros).toEqual(['Voltagem: até 20 caracteres.']);
		expect(r.faltando(dados, regras)).toEqual(['Preencha o campo Modelo.']);
		const m = r.validarProduto({ descricao: 'Torno', produto: 15, maquina: '4', marca: '2' }, r.regrasProduto({ PRODUTO_CLIENTE_ORDEM_SERVICO: 'MAQUINA' })).dados;
		expect([m.produto, m.maquina, m.marca]).toEqual([0, 4, 2]);
	});
	test('descrição obrigatória', () => {
		const regras = r.regrasProduto({});
		expect(r.faltando(r.validarProduto({}, regras).dados, regras)).toEqual(['Preencha o campo Descrição.']);
	});
});
