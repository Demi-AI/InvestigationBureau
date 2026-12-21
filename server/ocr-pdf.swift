// server/ocr-pdf.swift — macOS 內建 Vision OCR：把 PDF 每頁轉點陣圖後辨認文字。
// 用於「文字層損壞」的 PDF（例如 CID 字型缺少 ToUnicode 對照表、pdf.js 抽不出中文的文件）。
//
// 用法：swift server/ocr-pdf.swift <pdf 路徑> [最多頁數，預設 40]
// 輸出：每頁文字以空行分隔，印到 stdout。失敗時以非零退出碼結束、stdout 為空。
//
// 依賴：PDFKit（轉點陣圖）＋ Vision（VNRecognizeTextRequest 辨認繁中與英文）。

import Foundation
import PDFKit
import Vision
import Quartz

let args = CommandLine.arguments
guard args.count >= 2 else {
  FileHandle.standardError.write("usage: ocr-pdf <pdf> [maxPages]\n".data(using: .utf8)!)
  exit(1)
}
let url = URL(fileURLWithPath: args[1])
let maxPages = args.count >= 3 ? (Int(args[2]) ?? 40) : 40

guard let doc = PDFDocument(url: url) else {
  exit(2)
}
let pageCount = min(doc.pageCount, maxPages)

// 第一階段（串行）：把每頁轉成點陣圖。渲染很快，平行化收益小。
var images: [CGImage?] = Array(repeating: nil, count: pageCount)
for i in 0..<pageCount {
  guard let page = doc.page(at: i), let cgPage = page.pageRef else { continue }
  let box = cgPage.getBoxRect(.mediaBox)
  guard box.width > 0, box.height > 0 else { continue }
  let scale: CGFloat = 2.0 // ~144 DPI，OCR 準確度優先
  let w = Int(box.width * scale)
  let h = Int(box.height * scale)
  guard let ctx = CGContext(
    data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
    space: CGColorSpaceCreateDeviceRGB(),
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
  ) else { continue }
  // 白底（避免透明背景影響 OCR）
  ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
  ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
  ctx.scaleBy(x: scale, y: scale)
  ctx.drawPDFPage(cgPage)
  images[i] = ctx.makeImage()
}

// 第二階段（平行）：Vision OCR 每頁互不依賴，平行跑大幅縮短總時間。
// 多執行緒寫同一個 Swift Array 是 data race，回填用 NSLock 保護；
// 空頁跳過（與串行版語意完全一致），輸出內容與串行版相同。
let lock = NSLock()
var texts = [String](repeating: "", count: pageCount)
DispatchQueue.concurrentPerform(iterations: pageCount) { i in
  guard let img = images[i] else { return }
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.recognitionLanguages = ["zh-Hant", "en-US"]
  request.usesLanguageCorrection = true
  let handler = VNImageRequestHandler(cgImage: img, options: [:])
  var pageText = ""
  do {
    try handler.perform([request])
    pageText = (request.results ?? [])
      .compactMap { $0.topCandidates(1).first?.string }
      .joined(separator: "\n")
  } catch {
    pageText = ""
  }
  lock.lock()
  texts[i] = pageText
  lock.unlock()
}
let output = texts.filter { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }.joined(separator: "\n\n")

print(output)