/*
 * Novidades da Xkey (pasta novidades/ da API): toda pasta precisa estar no padrão (nome AAAA-MM-DD-assunto,
 * novidade.json com título, descrição, módulo, datas de início e fim e de 1 a 3 prints válidos). Uma pasta com
 * problema ficaria de fora do modal sem ninguém perceber: este teste reprova a entrega.
 * Rodar: npx jest test/geral/novidade_catalogo
 */
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../databases/fachada', () => ({ aoAbrirEmpresa: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ porEmpresa: (criar) => { const o = criar(); return () => o; } }));

const fs = require('fs');
const os = require('os');
const path = require('path');
const novidade = require('../../services/geral/novidade');

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);

function pastaTemporaria(novidades) {
	const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'novidades-'));
	for (const [chave, { json, arquivos = {} }] of Object.entries(novidades)) {
		fs.mkdirSync(path.join(raiz, chave));
		if (json !== undefined) fs.writeFileSync(path.join(raiz, chave, 'novidade.json'), typeof json === 'string' ? json : JSON.stringify(json));
		for (const [nome, conteudo] of Object.entries(arquivos)) fs.writeFileSync(path.join(raiz, chave, nome), conteudo);
	}
	return raiz;
}

const VALIDA = {
	titulo: 'Tela nova', descricao: 'O que é e onde fica.', modulo: 3,
	data_inicio: '2026-12-02', data_fim: '2027-01-01', link_wiki: '', imagens: ['1.png'],
};

describe('pasta novidades/ do repositório', () => {
	test('todas as novidades estão no padrão (nenhuma fica de fora)', () => {
		const { erros } = novidade.lerCatalogo();
		expect(erros).toEqual([]);
	});

	test('cada novidade tem de 1 a 3 prints e as datas de início e fim', () => {
		for (const item of novidade.lerCatalogo().itens) {
			expect(item.imagens.length).toBeGreaterThanOrEqual(1);
			expect(item.imagens.length).toBeLessThanOrEqual(3);
			expect(item.dados.data_inicio).toMatch(/^\d{4}-\d{2}-\d{2}$/);
			expect(item.dados.data_fim >= item.dados.data_inicio).toBe(true);
		}
	});
});

describe('leitura da pasta', () => {
	test('novidade válida: dados, prints na ordem e versão (MD5 dos arquivos)', () => {
		const raiz = pastaTemporaria({ '2026-12-02-tela-nova': { json: { ...VALIDA, imagens: ['2.png', '1.png'] }, arquivos: { '1.png': PNG, '2.png': PNG } } });
		const { itens, erros } = novidade.lerCatalogo(raiz);
		expect(erros).toEqual([]);
		expect(itens).toHaveLength(1);
		expect(itens[0]).toMatchObject({ chave: '2026-12-02-tela-nova', dados: { titulo: 'Tela nova', modulo: 3, data_fim: '2027-01-01' } });
		expect(itens[0].imagens.map((i) => i.nome)).toEqual(['2.png', '1.png']);
		expect(itens[0].versao).toMatch(/^[0-9a-f]{32}$/);
	});

	test('mudar um print muda a versão (a API regrava a novidade)', () => {
		const a = novidade.lerCatalogo(pastaTemporaria({ '2026-12-02-x': { json: VALIDA, arquivos: { '1.png': PNG } } })).itens[0].versao;
		const b = novidade.lerCatalogo(pastaTemporaria({ '2026-12-02-x': { json: VALIDA, arquivos: { '1.png': Buffer.concat([PNG, Buffer.from([2])]) } } })).itens[0].versao;
		expect(a).not.toBe(b);
	});

	test('sem print, mais de 3, print ausente ou que não é imagem: fica de fora com o motivo', () => {
		const raiz = pastaTemporaria({
			'2026-12-02-sem-print': { json: { ...VALIDA, imagens: [] } },
			'2026-12-02-quatro': { json: { ...VALIDA, imagens: ['1.png', '2.png', '3.png', '4.png'] }, arquivos: { '1.png': PNG, '2.png': PNG, '3.png': PNG, '4.png': PNG } },
			'2026-12-02-ausente': { json: { ...VALIDA, imagens: ['9.png'] } },
			'2026-12-02-texto': { json: VALIDA, arquivos: { '1.png': Buffer.from('não sou imagem nenhuma') } },
		});
		const { itens, erros } = novidade.lerCatalogo(raiz);
		expect(itens).toEqual([]);
		expect(erros.join('\n')).toMatch(/sem-print: informe de 1 a 3 prints/);
		expect(erros.join('\n')).toMatch(/quatro: informe de 1 a 3 prints/);
		expect(erros.join('\n')).toMatch(/ausente: print "9.png" não encontrado/);
		expect(erros.join('\n')).toMatch(/texto: Print 1 \(1.png\): formato não aceito/);
	});

	test('sem datas, fim antes do início, nome de pasta fora do padrão e JSON inválido', () => {
		const raiz = pastaTemporaria({
			'2026-12-02-sem-datas': { json: { ...VALIDA, data_inicio: '', data_fim: '' }, arquivos: { '1.png': PNG } },
			'2026-12-02-invertida': { json: { ...VALIDA, data_inicio: '2027-01-01', data_fim: '2026-12-02' }, arquivos: { '1.png': PNG } },
			'Tela Nova': { json: VALIDA, arquivos: { '1.png': PNG } },
			'2026-12-02-json': { json: '{ titulo: ', arquivos: { '1.png': PNG } },
		});
		const erros = novidade.lerCatalogo(raiz).erros.join('\n');
		expect(erros).toMatch(/sem-datas: Informe a data de início/);
		expect(erros).toMatch(/sem-datas: Informe a data de fim/);
		expect(erros).toMatch(/invertida: A data de fim deve ser igual ou posterior/);
		expect(erros).toMatch(/Tela Nova: nome da pasta fora do padrão/);
		expect(erros).toMatch(/json: novidade.json ausente ou inválido/);
	});

	test('print com caminho (../) é recusado', () => {
		const raiz = pastaTemporaria({ '2026-12-02-caminho': { json: { ...VALIDA, imagens: ['../1.png'] } } });
		expect(novidade.lerCatalogo(raiz).erros.join('\n')).toMatch(/nome inválido/);
	});
});
