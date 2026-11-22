/*
 * Leitor do arquivo OCOREN (services/vendas/ocoren/leitor.js) e tabela de códigos (codigos.js) — módulo puro, sem banco.
 * Cobre o layout 3.1 (arquivo fictício test/vendas/fixtures/ocoren_31_ficticio.txt, CNPJs de exemplo e notas inventadas),
 * o 5.0 (montado no teste pelas posições do manual), a detecção do layout, o erro por linha e os efeitos padrão.
 * Rodar: npx jest test/vendas/ocoren_leitor.test.js
 */
const fs = require('fs');
const path = require('path');
const leitor = require('../../services/vendas/ocoren/leitor');
const codigos = require('../../services/vendas/ocoren/codigos');
const { montar31 } = require('../../services/vendas/ocoren/gerador31');

const FIXTURE = path.join(__dirname, 'fixtures', 'ocoren_31_ficticio.txt');

// Linha 5.0 de 250 posições a partir de pedaços { posição: texto }
function linha50(tipo, pedacos) {
	const l = Array(250).fill(' ');
	tipo.split('').forEach((c, i) => { l[i] = c; });
	for (const [pos, texto] of Object.entries(pedacos)) String(texto).split('').forEach((c, i) => { l[Number(pos) - 1 + i] = c; });
	return l.join('');
}

describe('OCOREN 3.1', () => {
	const r = leitor.ler(fs.readFileSync(FIXTURE));

	test('detecta o layout pelo 2º registro (340) e lê o cabeçalho e a transportadora', () => {
		expect(r.layout).toBe('3.1');
		expect(r.cabecalho.remetente).toBe('TRANSPORTES EXEMPLO LTDA');
		expect(r.cabecalho.data_arquivo).toBe('2026-11-20 08:15:00');
		expect(r.transportadoras).toEqual([expect.objectContaining({ cnpj: '12345678000195', nome: 'TRANSPORTES EXEMPLO LTDA' })]);
	});

	test('lê cada 342 nas posições do manual (emissor, série, número, código, data/hora, observação, texto)', () => {
		expect(r.ocorrencias).toHaveLength(5);
		expect(r.ocorrencias[0]).toEqual(expect.objectContaining({
			cnpj_emissor: '11222333000181', serie: '1', numero_nf: 1001, codigo: '00', data_hora: '2026-11-18 09:10:00',
			texto_livre: 'COLETA REALIZADA NO REMETENTE', transportadora_cnpj: '12345678000195',
		}));
		expect(r.ocorrencias[1]).toEqual(expect.objectContaining({ codigo: '01', codigo_observacao: '03', descricao: 'Entrega Realizada Normalmente' }));
	});

	test('o 343 (redespacho) fica na ocorrência anterior, com o fim do recebedor como texto livre', () => {
		expect(r.ocorrencias[1]).toEqual(expect.objectContaining({
			redespacho_cnpj: '98765432000198', ct_filial: 'MGA', ct_serie: '1', ct_numero: '000000004321', redespacho_texto: 'RECEBEDOR FICTICIO 000000001234',
		}));
	});

	test('linha com data inválida vira erro da linha e as demais seguem (defeito D7 do desktop)', () => {
		expect(r.erros).toEqual([{ linha: 10, mensagem: expect.stringMatching(/data\/hora da ocorrência inválida/) }]);
	});

	test('arquivo em latin1 (ANSI) e em UTF-8 dão o mesmo texto', () => {
		const texto = montar31({ transportadora: { cnpj: '12345678000195', nome: 'TRANSPORTES ÁGUA AZUL' },
			ocorrencias: [{ cnpj_emissor: '11222333000181', serie: '1', numero_nf: 5, codigo: '06', data_hora: '2026-11-01 10:00', texto: 'ENDEREÇO NÃO LOCALIZADO' }] });
		const a = leitor.ler(Buffer.from(texto, 'latin1'));
		const b = leitor.ler(Buffer.from(texto, 'utf8'));
		expect(a.ocorrencias[0].texto_livre).toBe('ENDEREÇO NÃO LOCALIZADO');
		expect(b.ocorrencias[0].texto_livre).toBe('ENDEREÇO NÃO LOCALIZADO');
		expect(a.transportadoras[0].nome).toBe('TRANSPORTES ÁGUA AZUL');
	});

	test('vários blocos 341 no mesmo arquivo: cada ocorrência fica com a sua transportadora (D8)', () => {
		const t1 = montar31({ transportadora: { cnpj: '12345678000195', nome: 'PRIMEIRA' }, ocorrencias: [{ cnpj_emissor: '11222333000181', serie: '1', numero_nf: 1, codigo: '01', data_hora: '2026-11-01 10:00' }] });
		const segunda = ['341' + '98765432000198' + 'SEGUNDA'.padEnd(40, ' '), '342' + '11222333000181' + '1  ' + '00000002' + '01' + '01112026' + '1100' + '00'].map((l) => l.padEnd(120, ' ')).join('\r\n');
		const r2 = leitor.ler(t1 + segunda);
		expect(r2.transportadoras.map((t) => t.nome)).toEqual(['PRIMEIRA', 'SEGUNDA']);
		expect(r2.ocorrencias.map((o) => o.transportadora_cnpj)).toEqual(['12345678000195', '98765432000198']);
	});
});

describe('OCOREN 5.0', () => {
	const linhas = [
		linha50('000', { 4: 'TRANSPORTES EXEMPLO', 39: 'EMPRESA FICTICIA', 74: '201126', 80: '0815', 84: 'OCO502011001' }),
		linha50('540', { 4: 'OCORR502011001' }),
		linha50('541', { 4: '12345678000195', 18: 'TRANSPORTES EXEMPLO LTDA' }),
		linha50('542', { 4: '11222333000181', 18: '1  ', 21: '000001001', 30: '001', 33: '19112026', 41: '1432', 45: '03', 127: 'MGA', 137: '1', 142: '000000004321', 154: '1' }),
		linha50('543', { 4: 'RECEBIDO NA PORTARIA', 74: 'POR MARIA FICTICIA' }),
		linha50('544', { 4: '00000100', 20: 'PROD-1' }),
		linha50('542', { 4: '11222333000181', 18: '1  ', 21: '000001002', 30: '105', 33: '20112026', 41: '0900' }),
		linha50('545', { 4: '98765432000198', 18: '12345678000195', 32: 'CWB', 42: '2', 47: '000000009999' }),
		linha50('549', { 4: '0002' }),
	].join('\n');
	const r = leitor.ler(linhas);

	test('detecta pelo 540 e lê o 542 com número de 9 dígitos e código de 3', () => {
		expect(r.layout).toBe('5.0');
		expect(r.erros).toEqual([]);
		expect(r.ocorrencias[0]).toEqual(expect.objectContaining({
			numero_nf: 1001, codigo: '01', data_hora: '2026-11-19 14:32:00', codigo_observacao: '03', ct_filial: 'MGA', ct_numero: '000000004321', tipo_entrega: '1',
		}));
		expect(r.ocorrencias[1]).toEqual(expect.objectContaining({ numero_nf: 1002, codigo: '105', descricao: 'Entrega efetuada no cliente pela Transportadora de Redespacho' }));
	});

	test('543 junta o texto livre; 545 traz o redespacho; 544 é contado como ignorado', () => {
		expect(r.ocorrencias[0].texto_livre).toBe('RECEBIDO NA PORTARIA POR MARIA FICTICIA');
		expect(r.ocorrencias[1]).toEqual(expect.objectContaining({ redespacho_cnpj: '98765432000198', ct_filial: 'CWB', ct_serie: '2', ct_numero: '000000009999' }));
		expect(r.ignorados).toEqual({ 544: 1 });
	});

	test('finalizador 549 com quantidade diferente vira aviso', () => {
		const r2 = leitor.ler(linhas.replace(linha50('549', { 4: '0002' }), linha50('549', { 4: '0003' })));
		expect(r2.erros).toEqual([expect.objectContaining({ mensagem: expect.stringMatching(/549.*3 ocorrência/) })]);
	});
});

describe('detecção e validação', () => {
	test('arquivo vazio', () => {
		expect(leitor.ler(Buffer.from('')).erros[0].mensagem).toMatch(/vazio/);
	});
	test('arquivo que não é OCOREN não tem layout', () => {
		const r = leitor.ler('000XXX\n999YYY\n');
		expect(r.layout).toBe('');
		expect(r.erros[0].mensagem).toMatch(/340 \(3.1\) ou 540 \(5.0\)/);
	});
	test('valida CNPJ, número e código, listando todos os problemas da linha', () => {
		const t = montar31({ transportadora: { cnpj: '12345678000195', nome: 'X' }, ocorrencias: [{ linhaBruta: '342' + 'ABC'.padEnd(14, ' ') + '1  ' + '00000000' + 'XX' + '01112026' + '1000' } ] });
		const r = leitor.ler(t);
		expect(r.ocorrencias).toHaveLength(0);
		expect(r.erros[0].mensagem).toMatch(/CNPJ do emissor.*número da nota.*código da ocorrência/);
	});
	test('data/hora: dia que não existe e hora fora do relógio são inválidos', () => {
		expect(leitor.dataHora('30022026', '1000')).toBeNull();
		expect(leitor.dataHora('01112026', '2460')).toBeNull();
		expect(leitor.dataHora('01112026', '')).toBe('2026-11-01 00:00:00');
		expect(leitor.dataHora('011126', '0930')).toBe('2026-11-01 09:30:00');
	});
});

describe('códigos e efeitos padrão (decisões de 22/11/2026)', () => {
	test('entregue: 01, 02, 31 e 91 (como o desktop), 24 (reentregue) e 105 do 5.0', () => {
		['01', '02', '24', '31', '91', '105'].forEach((c) => expect(codigos.efeitoPadrao(c)).toBe('ENTREGUE'));
	});
	test('coleta: 00 e 67', () => {
		expect(codigos.efeitoPadrao('0')).toBe('COLETA');
		expect(codigos.efeitoPadrao('67')).toBe('COLETA');
	});
	test('recusa, extravio e avaria são problema (só informam); 21 só informa', () => {
		['03', '80', '78', '25', '101'].forEach((c) => expect(codigos.efeitoPadrao(c)).toBe('PROBLEMA'));
		expect(codigos.efeitoPadrao('21')).toBe('INFORMA');
	});
	test('códigos de problema avisam o vendedor por padrão; os demais não', () => {
		['03', '80', '78', '25', '101'].forEach((c) => expect(codigos.avisarVendedorPadrao(c)).toBe('S'));
		['01', '24', '00', '21', '91'].forEach((c) => expect(codigos.avisarVendedorPadrao(c)).toBe('N'));
		const p = codigos.padroes();
		expect(p.find((c) => c.codigo === '80').avisar_vendedor).toBe('S');
		expect(p.find((c) => c.codigo === '21').avisar_vendedor).toBe('N');
	});
	test('texto gravado no histórico igual ao do desktop', () => {
		expect(codigos.textoDesktop('1')).toBe('01 - Entrega Realizada Normalmente');
		expect(codigos.textoDesktop('091')).toBe('91 - Entrega Programada');
		expect(codigos.descricao('777')).toBe('Código 777');
	});
	test('tabela completa de 00 a 99', () => {
		const lista = codigos.padroes().map((c) => c.codigo);
		for (let i = 0; i < 100; i++) expect(lista).toContain(String(i).padStart(2, '0'));
	});
});
