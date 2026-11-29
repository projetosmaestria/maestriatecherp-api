const f = require('../../services/geral/fotos_cadastro');
const r = require('../../services/geral/cliente_arquivos_regras');

describe('fotos de cadastro (clientes e marcas)', () => {
	test('nome do arquivo na pasta de fotos e só apaga os do SAX Web do próprio registro', () => {
		expect(f.nomeArquivo('marca', 4, 123)).toBe('marca-4-123.jpg');
		expect(f.arquivoDoDono('marca', 'marca-4-123.jpg', 4)).toBe(true);
		expect(f.arquivoDoDono('marca', 'marca-4-123.jpg', 5)).toBe(false);
		expect(f.arquivoDoDono('marca', 'cliente-4-123.jpg', 4)).toBe(false);
		expect(f.arquivoDoDono('marca', 'MARCAS\\logo.jpg', 4)).toBe(false);
	});
	test('clientes continuam com o mesmo nome de arquivo', () => {
		expect(r.nomeArquivoFoto(7, 99)).toBe(f.nomeArquivo('cliente', 7, 99));
		expect(r.arquivoFotoDoCliente('cliente-7-99.jpg', 7)).toBe(true);
	});
	test('descrição: a digitada, ou o nome do arquivo sem extensão, até 50 caracteres', () => {
		expect(f.descricaoFoto('  Logotipo  ', 'x.png')).toEqual({ descricao: 'Logotipo', erro: '' });
		expect(f.descricaoFoto('', 'logo: nova?.png')).toEqual({ descricao: 'logo nova', erro: '' });
		expect(f.descricaoFoto('', 'a'.repeat(80) + '.jpg').descricao).toHaveLength(50);
		expect(f.descricaoFoto('x'.repeat(51), 'a.jpg').erro).toMatch(/50 caracteres/);
	});
	test('situação conforme o parâmetro GRAVAR_FOTO e a pasta', () => {
		expect(f.situacao({ modo: 'I' }).modo).toBe('I');
		expect(f.situacao({ modo: 'C', acessivel: true }).aviso).toBe('');
		expect(f.situacao({ modo: 'C', acessivel: false }).aviso).toMatch(/não tem acesso à pasta/);
	});
	test('criar devolve os tratadores', () => {
		const fotos = f.criar({ tabela: 'fotos_marca', coluna: 'MARCA', prefixo: 'marca', noRegistro: 'na marca', log: 'teste' });
		expect(Object.keys(fotos).sort()).toEqual(['alterar', 'imagem', 'incluir', 'lista', 'listar', 'remover', 'removerDoRegistro', 'renumerar']);
	});
});
